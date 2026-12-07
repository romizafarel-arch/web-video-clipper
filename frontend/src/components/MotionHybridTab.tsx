import { useCallback, useEffect, useMemo, useRef, useState, type FC, type ReactNode } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import {
  AlertCircle,
  CheckCircle2,
  Clapperboard,
  Download,
  Eye,
  EyeOff,
  Film,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  Square,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import type { EditableClip } from '../types';
import {
  cancelClipMotionJob,
  fetchClipMotionJob,
  fetchClipMotionState,
  planClipMotion,
  promoteClipMotion,
  startClipMotionRender,
  type MotionPlanResponse,
  type MotionRenderedOutput,
  type MotionRenderJobStatus,
} from '../lib/api';
import { HybridMotionComposition } from '../remotion/HybridMotionComposition';
import { HYBRID_THEMES } from '../remotion/themes';
import {
  resolveCanvasSize,
  type ExplainerPayload,
  type HybridMotionSpec,
  type HybridScene,
  type HybridThemeId,
} from '../remotion/types';

export interface MotionHybridTabProps {
  clip: EditableClip;
  isActive?: boolean;
  onVideoUrlUpdated?: (newWebUrl: string, sizeBytes?: number) => void;
}

const THEME_LIST = Object.values(HYBRID_THEMES);

const ARCHETYPE_LABELS: Record<string, string> = {
  metaphor_stage: 'Analogi Visual',
  surface_vs_depth: 'Luar vs Dalam',
  metric_counter: 'Live Counter',
  process_cycle: 'Alur Siklus',
  pill_stack: 'Poin Kunci',
};

const LABEL_CLS = 'text-xs font-semibold text-slate-300';
const FIELD_LABEL_CLS = 'mb-1 block text-[11px] font-medium text-slate-400';
const INPUT_CLS =
  'w-full min-h-[44px] px-3 py-2 rounded-xl bg-[#0a0a0f] border border-zinc-500 text-white text-xs font-medium placeholder:text-slate-400 focus-visible:border-violet-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400';

function Field({
  id,
  label,
  className,
  children,
}: {
  id: string;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className={FIELD_LABEL_CLS}>
        {label}
      </label>
      {children}
    </div>
  );
}

function formatRange(startMs: number, endMs: number): string {
  return `${(startMs / 1000).toFixed(1)}s – ${(endMs / 1000).toFixed(1)}s`;
}

function specContentSignature(spec: HybridMotionSpec | null): string {
  if (!spec) return '';
  const { videoSrc: _videoSrc, foregroundMaskVideoSrc: _maskSrc, ...rest } = spec;
  void _videoSrc;
  void _maskSrc;
  return JSON.stringify(rest);
}

function getExplainerHeadline(scene: Extract<HybridScene, { kind: 'explainer' }>): {
  primary: string;
  secondary: string;
} {
  const p = scene.payload;
  switch (p.archetype) {
    case 'metaphor_stage':
      return {
        primary: p.phaseBefore.titleHighlight,
        secondary: p.phaseAfter.titleHighlight,
      };
    case 'surface_vs_depth':
      return { primary: p.headerPrefix, secondary: p.headerHighlight };
    case 'metric_counter':
      return { primary: p.titlePrefix, secondary: p.titleHighlight };
    case 'process_cycle':
      return { primary: p.headerPrefix, secondary: p.headerHighlight };
    case 'pill_stack':
      return { primary: p.titlePrefix, secondary: p.titleHighlight };
  }
}

function updateExplainerHeadline(
  scene: Extract<HybridScene, { kind: 'explainer' }>,
  field: 'primary' | 'secondary',
  value: string
): Extract<HybridScene, { kind: 'explainer' }> {
  const p = scene.payload;
  switch (p.archetype) {
    case 'metaphor_stage':
      return {
        ...scene,
        payload:
          field === 'primary'
            ? { ...p, phaseBefore: { ...p.phaseBefore, titleHighlight: value } }
            : { ...p, phaseAfter: { ...p.phaseAfter, titleHighlight: value } },
      };
    case 'surface_vs_depth':
      return {
        ...scene,
        payload:
          field === 'primary'
            ? { ...p, headerPrefix: value }
            : { ...p, headerHighlight: value },
      };
    case 'metric_counter':
      return {
        ...scene,
        payload:
          field === 'primary'
            ? { ...p, titlePrefix: value }
            : { ...p, titleHighlight: value },
      };
    case 'process_cycle':
      return {
        ...scene,
        payload:
          field === 'primary'
            ? { ...p, headerPrefix: value }
            : { ...p, headerHighlight: value },
      };
    case 'pill_stack':
      return {
        ...scene,
        payload:
          field === 'primary'
            ? { ...p, titlePrefix: value }
            : { ...p, titleHighlight: value },
      };
  }
}

export const MotionHybridTab: FC<MotionHybridTabProps> = ({
  clip,
  isActive = true,
  onVideoUrlUpdated,
}) => {
  const [planMeta, setPlanMeta] = useState<Omit<MotionPlanResponse, 'spec'> | null>(null);
  const [spec, setSpec] = useState<HybridMotionSpec | null>(null);
  const [disabledIds, setDisabledIds] = useState<Record<string, boolean>>({});
  const clipKey = clip.session_folder ? `${clip.session_folder}:${clip.clip_index}` : '';
  const [loadedClipKey, setLoadedClipKey] = useState<string>('');
  const isLoadingState = Boolean(clipKey) && loadedClipKey !== clipKey;
  const [isPlanning, setIsPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);

  const hasBurnedSubtitles = clip.subtitle_style !== 'none';
  const [quality, setQuality] = useState<'fast' | 'final'>('fast');
  const [prepareHookMask, setPrepareHookMask] = useState(true);
  const [showMotionCaptions, setShowMotionCaptions] = useState<boolean>(() => !hasBurnedSubtitles);
  const [renderJob, setRenderJob] = useState<MotionRenderJobStatus | null>(null);
  const [renderedOutput, setRenderedOutput] = useState<MotionRenderedOutput | null>(null);
  const [renderedSpecSig, setRenderedSpecSig] = useState<string | null>(null);
  const [isPromoted, setIsPromoted] = useState(false);
  const [canRevert, setCanRevert] = useState(false);
  const [isPromoting, setIsPromoting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const pollTimerRef = useRef<number | null>(null);
  const playerRef = useRef<PlayerRef | null>(null);
  const pendingRenderSigRef = useRef<string | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const startPollingJob = useCallback(
    (jobId: string) => {
      stopPolling();
      let consecutiveErrors = 0;
      pollTimerRef.current = window.setInterval(async () => {
        try {
          const st = await fetchClipMotionJob(jobId);
          consecutiveErrors = 0;
          setRenderJob(st);
          if (st.hook_mask_url) {
            setSpec((prev) =>
              prev
                ? {
                    ...prev,
                    foregroundMaskVideoSrc: st.hook_mask_url ?? undefined,
                    foregroundMaskStartSec: st.hook_mask_start_sec ?? prev.foregroundMaskStartSec ?? 0,
                  }
                : prev
            );
          }
          if (st.status === 'completed' || st.status === 'failed' || st.status === 'cancelled') {
            stopPolling();
            setIsCancelling(false);
            if (st.status === 'completed' && st.output_url) {
              setRenderedOutput({
                url: st.output_url,
                filename: st.filename || 'motion-hybrid.mp4',
                size_bytes: st.size_bytes ?? 0,
                is_stale: false,
              });
              if (pendingRenderSigRef.current !== null) {
                setRenderedSpecSig(pendingRenderSigRef.current);
              }
              toast.success('Render Motion Hybrid selesai! Klik "Jadikan Klip Utama" agar tersimpan di Riwayat & Publish.');
            } else if (st.status === 'failed') {
              toast.error(st.error || 'Render Motion Hybrid gagal.');
            } else if (st.status === 'cancelled') {
              toast.info('Render Motion Hybrid dibatalkan.');
            }
          }
        } catch (err) {
          consecutiveErrors += 1;
          if (consecutiveErrors >= 5) {
            stopPolling();
            const msg = err instanceof Error ? err.message : 'Koneksi ke server render terputus.';
            setRenderJob((prev) => (prev ? { ...prev, status: 'failed', stage: 'Gagal memeriksa status render.', error: msg } : prev));
            toast.error(msg);
          }
        }
      }, 1500);
    },
    [stopPolling]
  );

  useEffect(() => {
    return () => {
      stopPolling();
    };
  }, [stopPolling]);

  useEffect(() => {
    if (!isActive) {
      playerRef.current?.pause();
    }
  }, [isActive]);

  useEffect(() => {
    const folder = clip.session_folder;
    const clipIndex = clip.clip_index;
    if (!folder) return;

    let alive = true;
    stopPolling();

    fetchClipMotionState(folder, clipIndex)
      .then((state) => {
        if (!alive) return;
        setPlanError(null);
        setDisabledIds({});
        const resolvedShowCaptions =
          state.spec?.hideTalkingCaptions !== undefined
            ? !state.spec.hideTalkingCaptions
            : !hasBurnedSubtitles;
        setSpec(state.spec);
        setShowMotionCaptions(resolvedShowCaptions);
        setRenderedOutput(state.rendered_output);
        if (state.rendered_output && !state.rendered_output.is_stale && state.spec) {
          setRenderedSpecSig(
            specContentSignature({
              ...state.spec,
              hideTalkingCaptions: !resolvedShowCaptions,
            })
          );
        } else {
          setRenderedSpecSig(null);
        }
        setIsPromoted(state.is_promoted);
        setCanRevert(state.can_revert);
        if (state.active_job) {
          setRenderJob(state.active_job);
          setQuality(state.active_job.quality);
          startPollingJob(state.active_job.job_id);
        } else {
          setRenderJob(null);
        }
      })
      .catch(() => {
        if (!alive) return;
        setPlanError(null);
        setDisabledIds({});
      })
      .finally(() => {
        if (alive) setLoadedClipKey(clipKey);
      });

    return () => {
      alive = false;
    };
  }, [clip.session_folder, clip.clip_index, clipKey, hasBurnedSubtitles, startPollingJob, stopPolling]);

  const effectiveSpec = useMemo<HybridMotionSpec | null>(() => {
    if (!spec) return null;
    const filteredScenes = spec.scenes.filter(
      (sc) => !(sc.kind === 'explainer' && disabledIds[sc.id])
    );
    return {
      ...spec,
      hideTalkingCaptions: !showMotionCaptions,
      scenes: filteredScenes,
    };
  }, [spec, disabledIds, showMotionCaptions]);

  const canvasSize = useMemo(
    () => resolveCanvasSize(effectiveSpec?.aspectRatio || '9:16', 1),
    [effectiveSpec?.aspectRatio]
  );

  const handlePlan = async (useAi: boolean) => {
    if (!clip.session_folder) {
      setPlanError('Klip belum memiliki folder sesi.');
      return;
    }
    setIsPlanning(true);
    setPlanError(null);
    setRenderJob(null);
    try {
      const res = await planClipMotion({
        session_folder: clip.session_folder,
        clip_index: clip.clip_index,
        theme_override: spec?.theme ?? null,
        use_ai: useAi,
      });
      setSpec(res.spec);
      setShowMotionCaptions(
        res.spec.hideTalkingCaptions !== undefined
          ? !res.spec.hideTalkingCaptions
          : !hasBurnedSubtitles
      );
      setDisabledIds({});
      setRenderedSpecSig(null);
      setPlanMeta({
        plan_source: res.plan_source,
        footage_tone: res.footage_tone,
        word_count: res.word_count,
        has_hook_mask: res.has_hook_mask,
        hook_mask_start_sec: res.hook_mask_start_sec,
      });
      toast.success(
        res.plan_source === 'ai_director'
          ? `Rencana Motion AI siap (${HYBRID_THEMES[res.spec.theme].label})`
          : `Rencana Motion cepat siap (${HYBRID_THEMES[res.spec.theme].label})`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membuat rencana motion.';
      setPlanError(msg);
      toast.error(msg);
    } finally {
      setIsPlanning(false);
    }
  };

  const handleThemeChange = (themeId: HybridThemeId) => {
    setSpec((prev) => (prev ? { ...prev, theme: themeId } : prev));
  };

  const handleHookTitleEdit = (sceneId: string, field: 'eyebrow' | 'title', value: string) => {
    setSpec((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        scenes: prev.scenes.map((sc) => {
          if (sc.id !== sceneId || sc.kind !== 'talking_head' || !sc.behindHeadTitle) {
            return sc;
          }
          return {
            ...sc,
            behindHeadTitle: {
              ...sc.behindHeadTitle,
              [field]: value.toUpperCase(),
            },
          };
        }),
      };
    });
  };

  const handleExplainerEdit = (sceneId: string, field: 'primary' | 'secondary', value: string) => {
    setSpec((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        scenes: prev.scenes.map((sc) => {
          if (sc.id !== sceneId || sc.kind !== 'explainer') return sc;
          return updateExplainerHeadline(sc, field, value.toUpperCase());
        }),
      };
    });
  };

  const handleExplainerPayload = (
    sceneId: string,
    updater: (payload: ExplainerPayload) => ExplainerPayload
  ) => {
    setSpec((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        scenes: prev.scenes.map((sc) =>
          sc.id === sceneId && sc.kind === 'explainer'
            ? { ...sc, payload: updater(sc.payload) }
            : sc
        ),
      };
    });
  };

  const handleSeekToScene = (sc: HybridScene) => {
    if (!effectiveSpec || !playerRef.current) return;
    const fps = effectiveSpec.fps || 30;
    const previewMs = sc.startMs + Math.min(900, Math.round((sc.endMs - sc.startMs) * 0.35));
    const maxFrame = Math.max(0, effectiveSpec.durationInFrames - 1);
    const targetFrame = Math.max(0, Math.min(maxFrame, Math.round((previewMs / 1000) * fps)));
    playerRef.current.seekTo(targetFrame);
  };

  const handleStartRender = async () => {
    if (!effectiveSpec || !clip.session_folder) return;
    stopPolling();
    setPlanError(null);
    setIsCancelling(false);
    pendingRenderSigRef.current = specContentSignature(effectiveSpec);

    try {
      const started = await startClipMotionRender({
        session_folder: clip.session_folder,
        clip_index: clip.clip_index,
        spec: effectiveSpec,
        quality,
        prepare_hook_mask: prepareHookMask,
      });

      setRenderJob({
        job_id: started.job_id,
        session_folder: clip.session_folder,
        clip_index: clip.clip_index,
        status: 'queued',
        stage: 'Menyiapkan worker render Remotion...',
        progress: 2,
        quality,
        output_url: null,
        filename: null,
        size_bytes: null,
        hook_mask_url: null,
        hook_mask_start_sec: null,
        error: null,
      });

      startPollingJob(started.job_id);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memulai render.';
      toast.error(msg);
      setPlanError(msg);
    }
  };

  const handleCancelRender = async () => {
    if (!renderJob) return;
    setIsCancelling(true);
    try {
      const cancelled = await cancelClipMotionJob(renderJob.job_id);
      stopPolling();
      setRenderJob(cancelled);
      toast.info('Render Motion Hybrid dibatalkan.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membatalkan render.';
      toast.error(msg);
    } finally {
      setIsCancelling(false);
    }
  };

  const handlePromote = async (revert: boolean) => {
    if (!clip.session_folder) return;
    setIsPromoting(true);
    try {
      const res = await promoteClipMotion({
        session_folder: clip.session_folder,
        clip_index: clip.clip_index,
        revert,
      });
      setIsPromoted(res.is_promoted);
      setCanRevert(res.can_revert);
      if (res.motion_source_url) {
        const nextSource = res.motion_source_url;
        setSpec((prev) => (prev ? { ...prev, videoSrc: nextSource } : prev));
      }
      onVideoUrlUpdated?.(res.web_url, res.size_bytes);
      toast.success(
        revert
          ? 'Klip utama dikembalikan ke rekaman asli.'
          : 'Klip Motion sekarang jadi klip utama (sinkron ke Riwayat & Publish).'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memperbarui klip utama.';
      toast.error(msg);
    } finally {
      setIsPromoting(false);
    }
  };

  const isRendering = renderJob?.status === 'queued' || renderJob?.status === 'running';
  const currentSpecSig = useMemo(() => specContentSignature(effectiveSpec), [effectiveSpec]);
  const isSpecModifiedSinceRender = Boolean(
    renderedOutput &&
      !renderedOutput.is_stale &&
      effectiveSpec &&
      (renderedSpecSig === null || currentSpecSig !== renderedSpecSig)
  );
  const isOutputStale = Boolean(renderedOutput && (renderedOutput.is_stale || isSpecModifiedSinceRender));

  return (
    <div className="space-y-5">
      <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="font-headline text-sm font-bold text-white">Motion Graphic Hybrid</h3>
            <p className="mt-0.5 text-xs text-slate-300">
              Gabung video asli, teks belakang kepala, dan explainer full-screen sesuai konteks topik.
            </p>
          </div>
          {planMeta && (
            <span className="rounded-lg border border-zinc-500 bg-black/40 px-2.5 py-1 font-mono text-[11px] text-slate-200">
              {planMeta.plan_source === 'ai_director' ? 'AI Director' : 'Mode Cepat'} · {planMeta.footage_tone.tone}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            disabled={isLoadingState || isPlanning || isRendering}
            onClick={() => handlePlan(true)}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white transition-colors hover:bg-violet-700 active:bg-violet-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:opacity-50"
          >
            {isPlanning ? (
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            ) : (
              <Clapperboard aria-hidden="true" className="h-4 w-4" />
            )}
            <span>{spec ? 'Susun Ulang via AI' : 'Buat Rencana Motion AI'}</span>
          </button>

          <button
            type="button"
            disabled={isLoadingState || isPlanning || isRendering}
            onClick={() => handlePlan(false)}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-zinc-500 bg-white/5 px-4 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/10 hover:text-white active:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:opacity-50"
          >
            <SlidersHorizontal aria-hidden="true" className="h-4 w-4 text-slate-200" />
            <span>Template Instan (Tanpa LLM)</span>
          </button>
        </div>

        {isLoadingState && (
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin text-violet-300" />
            <span>Memuat rencana motion tersimpan...</span>
          </div>
        )}

        {planError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200"
          >
            <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-rose-300" />
            <span>{planError}</span>
          </div>
        )}
      </div>

      {!effectiveSpec && !isLoadingState && !planError && (
        <div className="rounded-2xl border border-dashed border-zinc-600 bg-[#0a0a0f] p-5 text-center">
          <p className="text-xs font-semibold text-slate-200">Belum ada rencana motion untuk klip ini.</p>
          <p className="mt-1 text-xs text-slate-400">
            Pilih Buat Rencana Motion AI atau Template Instan untuk membuka preview 30fps, editor teks per scene, dan ekspor MP4.
          </p>
        </div>
      )}

      {effectiveSpec && spec && (
        <>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className={LABEL_CLS}>Live Preview Interaktif (30fps)</span>
              <span className="font-mono text-[11px] text-slate-300">
                {effectiveSpec.scenes.length} scene aktif
              </span>
            </div>
            <div className="mx-auto w-full max-w-[300px] overflow-hidden rounded-2xl border border-zinc-500 bg-black">
              <Player
                ref={playerRef}
                component={HybridMotionComposition}
                inputProps={effectiveSpec}
                durationInFrames={Math.max(30, effectiveSpec.durationInFrames)}
                fps={effectiveSpec.fps || 30}
                compositionWidth={canvasSize.width}
                compositionHeight={canvasSize.height}
                controls
                loop
                style={{
                  width: '100%',
                  aspectRatio: `${canvasSize.width} / ${canvasSize.height}`,
                }}
              />
            </div>
            {!spec.foregroundMaskVideoSrc && (
              <p className="text-center text-xs text-slate-400">
                Masking kepala hook diproses otomatis saat Render (sekitar 15-20 detik).
              </p>
            )}
          </div>

          <div className="space-y-2">
            <span className={LABEL_CLS}>Tema Warna (Sesuai Konteks Konten)</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {THEME_LIST.map((t) => {
                const active = spec.theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handleThemeChange(t.id)}
                    className={`flex min-h-[44px] items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                      active
                        ? 'border-violet-400 bg-violet-600/25 text-white'
                        : 'border-zinc-500 bg-[#0a0a0f] text-slate-200 hover:border-zinc-300 hover:text-white active:bg-white/10'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-white/25"
                      style={{ background: `linear-gradient(135deg, ${t.bgCenter}, ${t.bgEdge})` }}
                    >
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: t.accent }} />
                    </span>
                    <span className="truncate text-xs font-semibold">{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            <span className={LABEL_CLS}>Daftar Scene ({spec.scenes.length})</span>
            <div className="space-y-2.5">
              {spec.scenes.map((sc, idx) => {
                const isExplainer = sc.kind === 'explainer';
                const isDisabled = isExplainer && Boolean(disabledIds[sc.id]);
                const headline = isExplainer ? getExplainerHeadline(sc) : null;

                return (
                  <div
                    key={sc.id}
                    className={`space-y-3 rounded-xl border p-3.5 transition-opacity ${
                      isDisabled
                        ? 'border-zinc-700 bg-white/[0.01] opacity-60'
                        : 'border-zinc-600 bg-[#0c0c13]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[11px] font-bold text-slate-200">
                          #{idx + 1}
                        </span>
                        <span className="truncate text-xs font-bold text-white">
                          {isExplainer
                            ? `Explainer · ${ARCHETYPE_LABELS[sc.payload.archetype] || sc.payload.archetype}`
                            : sc.behindHeadTitle
                              ? 'Talking Head + Hook Belakang Kepala'
                              : 'Talking Head'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleSeekToScene(sc)}
                          title="Lompat preview ke scene ini"
                          aria-label={`Lompat preview ke scene ${idx + 1} (${formatRange(sc.startMs, sc.endMs)})`}
                          className="inline-flex min-h-[44px] items-center rounded-lg border border-zinc-500 bg-white/5 px-3 py-2 font-mono text-[11px] text-slate-200 transition-colors hover:border-violet-400 hover:text-white active:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                        >
                          {formatRange(sc.startMs, sc.endMs)}
                        </button>
                        {isExplainer && (
                          <button
                            type="button"
                            aria-pressed={!isDisabled}
                            onClick={() =>
                              setDisabledIds((prev) => ({ ...prev, [sc.id]: !prev[sc.id] }))
                            }
                            aria-label={isDisabled ? 'Aktifkan scene explainer' : 'Matikan scene explainer'}
                            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-zinc-500 bg-white/5 text-slate-200 transition-colors hover:bg-white/10 hover:text-white active:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                          >
                            {isDisabled ? (
                              <EyeOff aria-hidden="true" className="h-4 w-4" />
                            ) : (
                              <Eye aria-hidden="true" className="h-4 w-4" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>

                    {!isExplainer && sc.behindHeadTitle && (
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <Field id={`${sc.id}-hook-eyebrow`} label="Teks kecil hook">
                          <input
                            id={`${sc.id}-hook-eyebrow`}
                            type="text"
                            value={sc.behindHeadTitle.eyebrow || ''}
                            onChange={(e) => handleHookTitleEdit(sc.id, 'eyebrow', e.target.value)}
                            placeholder="Mis. ANALOGI"
                            className={INPUT_CLS}
                          />
                        </Field>
                        <Field id={`${sc.id}-hook-title`} label="Judul besar belakang kepala">
                          <input
                            id={`${sc.id}-hook-title`}
                            type="text"
                            value={sc.behindHeadTitle.title}
                            onChange={(e) => handleHookTitleEdit(sc.id, 'title', e.target.value)}
                            placeholder="1 kata utama"
                            className={INPUT_CLS}
                          />
                        </Field>
                      </div>
                    )}

                    {isExplainer && !isDisabled && headline && (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <Field id={`${sc.id}-headline-primary`} label="Judul utama">
                            <input
                              id={`${sc.id}-headline-primary`}
                              type="text"
                              value={headline.primary}
                              onChange={(e) => handleExplainerEdit(sc.id, 'primary', e.target.value)}
                              placeholder="Judul utama"
                              className={INPUT_CLS}
                            />
                          </Field>
                          <Field id={`${sc.id}-headline-secondary`} label="Kata highlight">
                            <input
                              id={`${sc.id}-headline-secondary`}
                              type="text"
                              value={headline.secondary}
                              onChange={(e) => handleExplainerEdit(sc.id, 'secondary', e.target.value)}
                              placeholder="Kata highlight"
                              className={INPUT_CLS}
                            />
                          </Field>
                        </div>

                        {sc.payload.archetype === 'pill_stack' && (
                          <div className="space-y-2">
                            {sc.payload.items.map((item, itemIdx) => (
                              <Field
                                key={`${sc.id}-pill-${itemIdx}`}
                                id={`${sc.id}-pill-${itemIdx}`}
                                label={`Poin ${itemIdx + 1}`}
                              >
                                <input
                                  id={`${sc.id}-pill-${itemIdx}`}
                                  type="text"
                                  value={item.label}
                                  onChange={(e) => {
                                    const val = e.target.value.toUpperCase();
                                    handleExplainerPayload(sc.id, (p) =>
                                      p.archetype === 'pill_stack'
                                        ? {
                                            ...p,
                                            items: p.items.map((it, i) =>
                                              i === itemIdx ? { ...it, label: val } : it
                                            ),
                                          }
                                        : p
                                    );
                                  }}
                                  placeholder={`Poin #${itemIdx + 1}`}
                                  className={INPUT_CLS}
                                />
                              </Field>
                            ))}
                          </div>
                        )}

                        {sc.payload.archetype === 'metric_counter' && (
                          <div className="space-y-2.5">
                            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                              <Field id={`${sc.id}-counter-prefix`} label="Prefix">
                                <input
                                  id={`${sc.id}-counter-prefix`}
                                  type="text"
                                  value={sc.payload.prefix || ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    handleExplainerPayload(sc.id, (p) =>
                                      p.archetype === 'metric_counter' ? { ...p, prefix: val } : p
                                    );
                                  }}
                                  placeholder="Rp"
                                  className={INPUT_CLS}
                                />
                              </Field>
                              <Field id={`${sc.id}-counter-from`} label="Nilai awal">
                                <input
                                  id={`${sc.id}-counter-from`}
                                  type="number"
                                  value={sc.payload.valueFrom}
                                  onChange={(e) => {
                                    const num = Number(e.target.value);
                                    if (!Number.isFinite(num)) return;
                                    handleExplainerPayload(sc.id, (p) =>
                                      p.archetype === 'metric_counter' ? { ...p, valueFrom: num } : p
                                    );
                                  }}
                                  className={INPUT_CLS}
                                />
                              </Field>
                              <Field id={`${sc.id}-counter-to`} label="Nilai akhir">
                                <input
                                  id={`${sc.id}-counter-to`}
                                  type="number"
                                  value={sc.payload.valueTo}
                                  onChange={(e) => {
                                    const num = Number(e.target.value);
                                    if (!Number.isFinite(num)) return;
                                    handleExplainerPayload(sc.id, (p) =>
                                      p.archetype === 'metric_counter' ? { ...p, valueTo: num } : p
                                    );
                                  }}
                                  className={INPUT_CLS}
                                />
                              </Field>
                              <Field id={`${sc.id}-counter-suffix`} label="Suffix">
                                <input
                                  id={`${sc.id}-counter-suffix`}
                                  type="text"
                                  value={sc.payload.suffix || ''}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    handleExplainerPayload(sc.id, (p) =>
                                      p.archetype === 'metric_counter' ? { ...p, suffix: val } : p
                                    );
                                  }}
                                  placeholder="%"
                                  className={INPUT_CLS}
                                />
                              </Field>
                            </div>
                            <Field id={`${sc.id}-counter-caption`} label="Caption bawah counter">
                              <input
                                id={`${sc.id}-counter-caption`}
                                type="text"
                                value={sc.payload.bottomCaption}
                                onChange={(e) => {
                                  const val = e.target.value.toUpperCase();
                                  handleExplainerPayload(sc.id, (p) =>
                                    p.archetype === 'metric_counter' ? { ...p, bottomCaption: val } : p
                                  );
                                }}
                                placeholder="Caption bawah counter"
                                className={INPUT_CLS}
                              />
                            </Field>
                          </div>
                        )}

                        {sc.payload.archetype === 'process_cycle' && (
                          <div className="space-y-2">
                            {sc.payload.steps.map((step, stepIdx) => (
                              <div
                                key={`${sc.id}-step-${stepIdx}`}
                                className="grid grid-cols-1 gap-2 sm:grid-cols-3"
                              >
                                <Field
                                  id={`${sc.id}-step-badge-${stepIdx}`}
                                  label={`Badge langkah ${stepIdx + 1}`}
                                >
                                  <input
                                    id={`${sc.id}-step-badge-${stepIdx}`}
                                    type="text"
                                    value={step.badge}
                                    onChange={(e) => {
                                      const val = e.target.value.toUpperCase();
                                      handleExplainerPayload(sc.id, (p) =>
                                        p.archetype === 'process_cycle'
                                          ? {
                                              ...p,
                                              steps: p.steps.map((st, i) =>
                                                i === stepIdx ? { ...st, badge: val } : st
                                              ),
                                            }
                                          : p
                                      );
                                    }}
                                    placeholder={`0${stepIdx + 1}`}
                                    className={INPUT_CLS}
                                  />
                                </Field>
                                <Field
                                  id={`${sc.id}-step-label-${stepIdx}`}
                                  label={`Label langkah ${stepIdx + 1}`}
                                  className="sm:col-span-2"
                                >
                                  <input
                                    id={`${sc.id}-step-label-${stepIdx}`}
                                    type="text"
                                    value={step.label}
                                    onChange={(e) => {
                                      const val = e.target.value.toUpperCase();
                                      handleExplainerPayload(sc.id, (p) =>
                                        p.archetype === 'process_cycle'
                                          ? {
                                              ...p,
                                              steps: p.steps.map((st, i) =>
                                                i === stepIdx ? { ...st, label: val } : st
                                              ),
                                            }
                                          : p
                                      );
                                    }}
                                    placeholder={`Langkah #${stepIdx + 1}`}
                                    className={INPUT_CLS}
                                  />
                                </Field>
                              </div>
                            ))}
                          </div>
                        )}

                        {sc.payload.archetype === 'surface_vs_depth' && (
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            <Field id={`${sc.id}-surface-title`} label="Teks permukaan (luar)">
                              <input
                                id={`${sc.id}-surface-title`}
                                type="text"
                                value={sc.payload.surfaceTitle}
                                onChange={(e) => {
                                  const val = e.target.value.toUpperCase();
                                  handleExplainerPayload(sc.id, (p) =>
                                    p.archetype === 'surface_vs_depth' ? { ...p, surfaceTitle: val } : p
                                  );
                                }}
                                placeholder="Teks luar"
                                className={INPUT_CLS}
                              />
                            </Field>
                            <Field id={`${sc.id}-depth-label`} label="Label kedalaman (dalam)">
                              <input
                                id={`${sc.id}-depth-label`}
                                type="text"
                                value={sc.payload.depthLabel}
                                onChange={(e) => {
                                  const val = e.target.value.toUpperCase();
                                  handleExplainerPayload(sc.id, (p) =>
                                    p.archetype === 'surface_vs_depth' ? { ...p, depthLabel: val } : p
                                  );
                                }}
                                placeholder="Label dalam"
                                className={INPUT_CLS}
                              />
                            </Field>
                          </div>
                        )}

                        {sc.payload.archetype === 'metaphor_stage' && (
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            <Field id={`${sc.id}-metaphor-before`} label="Status sebelum">
                              <input
                                id={`${sc.id}-metaphor-before`}
                                type="text"
                                value={sc.payload.statusCard.beforeText}
                                onChange={(e) => {
                                  const val = e.target.value.toUpperCase();
                                  handleExplainerPayload(sc.id, (p) =>
                                    p.archetype === 'metaphor_stage'
                                      ? { ...p, statusCard: { ...p.statusCard, beforeText: val } }
                                      : p
                                  );
                                }}
                                placeholder="Status sebelum"
                                className={INPUT_CLS}
                              />
                            </Field>
                            <Field id={`${sc.id}-metaphor-after`} label="Status sesudah">
                              <input
                                id={`${sc.id}-metaphor-after`}
                                type="text"
                                value={sc.payload.statusCard.afterText}
                                onChange={(e) => {
                                  const val = e.target.value.toUpperCase();
                                  handleExplainerPayload(sc.id, (p) =>
                                    p.archetype === 'metaphor_stage'
                                      ? { ...p, statusCard: { ...p.statusCard, afterText: val } }
                                      : p
                                  );
                                }}
                                placeholder="Status sesudah"
                                className={INPUT_CLS}
                              />
                            </Field>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={LABEL_CLS}>Export Motion MP4</span>
              <div
                role="group"
                aria-label="Kualitas render Motion MP4"
                className="inline-flex gap-1 rounded-xl border border-zinc-500 bg-[#0a0a0f] p-1"
              >
                {(['fast', 'final'] as const).map((q) => (
                  <button
                    key={q}
                    type="button"
                    aria-pressed={quality === q}
                    disabled={isRendering}
                    onClick={() => setQuality(q)}
                    className={`min-h-[44px] rounded-lg px-3.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:opacity-50 ${
                      quality === q
                        ? 'bg-violet-600 text-white hover:bg-violet-700'
                        : 'text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {q === 'fast' ? 'Fast 720p' : 'Final 1080p'}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex min-h-[44px] items-center gap-3 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={prepareHookMask}
                disabled={isRendering}
                onChange={(e) => setPrepareHookMask(e.target.checked)}
                className="h-4 w-4 shrink-0 rounded border-zinc-500 bg-[#0a0a0f] accent-violet-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              />
              <span>Aktifkan masking kepala hook (Text-Behind-Person, khusus 3-5 detik awal)</span>
            </label>

            <label className="flex min-h-[44px] items-center gap-3 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={showMotionCaptions}
                disabled={isRendering}
                onChange={(e) => setShowMotionCaptions(e.target.checked)}
                className="h-4 w-4 shrink-0 rounded border-zinc-500 bg-[#0a0a0f] accent-violet-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              />
              <span>
                Tampilkan caption bawah Motion
                {hasBurnedSubtitles && (
                  <span className="ml-1 text-slate-400">(nonaktif default karena klip punya subtitle burned-in)</span>
                )}
              </span>
            </label>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isRendering || isPromoting}
                onClick={handleStartRender}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950 transition-colors hover:bg-emerald-400 active:bg-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-50"
              >
                {isRendering ? (
                  <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                ) : (
                  <Film aria-hidden="true" className="h-4 w-4" />
                )}
                <span>{isRendering ? 'Sedang Merender Motion MP4...' : 'Render Motion Hybrid MP4'}</span>
              </button>

              {isRendering && renderJob && (
                <button
                  type="button"
                  disabled={isCancelling}
                  onClick={handleCancelRender}
                  className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-rose-500/50 bg-rose-500/15 px-4 text-xs font-bold text-rose-200 transition-colors hover:bg-rose-500/25 active:bg-rose-500/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-50"
                >
                  {isCancelling ? (
                    <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Square aria-hidden="true" className="h-3.5 w-3.5 fill-current" />
                  )}
                  <span>Batalkan</span>
                </button>
              )}
            </div>

            {renderJob && (
              <div className="space-y-2 rounded-xl border border-zinc-600 bg-[#0a0a0f] p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate text-slate-200">{renderJob.stage}</span>
                  <span className="font-mono font-bold text-violet-300">{renderJob.progress}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      renderJob.status === 'failed'
                        ? 'bg-rose-500'
                        : renderJob.status === 'cancelled'
                          ? 'bg-amber-400'
                          : renderJob.status === 'completed'
                            ? 'bg-emerald-400'
                            : 'bg-violet-500'
                    }`}
                    style={{ width: `${Math.max(3, renderJob.progress)}%` }}
                  />
                </div>
                {renderJob.error && (
                  <p role="alert" className="text-xs text-rose-300">
                    {renderJob.error}
                  </p>
                )}
              </div>
            )}

            {renderedOutput && !isRendering && (
              <div className="space-y-2.5 rounded-xl border border-zinc-600 bg-[#0a0a0f] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                    <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
                    {isPromoted ? 'Aktif sebagai Klip Utama' : 'Hasil Motion MP4 Tersedia'}
                  </span>
                  {renderedOutput.size_bytes > 0 && (
                    <span className="font-mono text-[11px] text-slate-300">
                      {(renderedOutput.size_bytes / (1024 * 1024)).toFixed(1)} MB
                    </span>
                  )}
                </div>

                {isOutputStale && (
                  <p role="status" className="text-xs text-amber-200">
                    {renderedOutput.is_stale
                      ? 'Klip dasar atau rencana motion berubah setelah render terakhir. Render ulang dulu sebelum promosi.'
                      : 'Editan tema, teks, scene, atau caption belum masuk ke MP4 ini. Render ulang dulu sebelum promosi.'}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isPromoting}
                    onClick={() => handlePromote(false)}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-3.5 text-xs font-bold text-white transition-colors hover:bg-violet-700 active:bg-violet-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:opacity-50"
                  >
                    {isPromoting ? (
                      <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload aria-hidden="true" className="h-3.5 w-3.5" />
                    )}
                    <span>{isPromoted ? 'Perbarui Klip Utama' : 'Jadikan Klip Utama'}</span>
                  </button>

                  <a
                    href={renderedOutput.url}
                    download={renderedOutput.filename || 'motion-hybrid.mp4'}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-zinc-500 bg-white/10 px-3.5 text-xs font-bold text-white no-underline transition-colors hover:bg-white/20 active:bg-white/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                  >
                    <Download aria-hidden="true" className="h-3.5 w-3.5" />
                    Unduh MP4
                  </a>

                  {canRevert && (
                    <button
                      type="button"
                      disabled={isPromoting}
                      onClick={() => handlePromote(true)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-zinc-500 bg-white/5 px-3.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/10 hover:text-white active:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:opacity-50"
                    >
                      <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                      <span>Klip Asli</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
