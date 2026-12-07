import { useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react';
import { Player, type PlayerRef } from '@remotion/player';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Film,
  Loader2,
  RotateCcw,
  Sparkles,
  Square,
  Upload,
  Zap,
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

const LABEL_CLS = 'font-mono text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400';
const INPUT_CLS =
  'w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0a0a0f] border border-white/10 text-white text-xs font-medium focus:border-violet-500 focus:outline-none';

function formatRange(startMs: number, endMs: number): string {
  return `${(startMs / 1000).toFixed(1)}s – ${(endMs / 1000).toFixed(1)}s`;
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

export const MotionHybridTab: FC<MotionHybridTabProps> = ({ clip, onVideoUrlUpdated }) => {
  const [planMeta, setPlanMeta] = useState<Omit<MotionPlanResponse, 'spec'> | null>(null);
  const [spec, setSpec] = useState<HybridMotionSpec | null>(null);
  const [disabledIds, setDisabledIds] = useState<Record<string, boolean>>({});
  const [isLoadingState, setIsLoadingState] = useState(false);
  const [isPlanning, setIsPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);

  const hasBurnedSubtitles = clip.subtitle_style !== 'none';
  const [quality, setQuality] = useState<'fast' | 'final'>('fast');
  const [prepareHookMask, setPrepareHookMask] = useState(true);
  const [showMotionCaptions, setShowMotionCaptions] = useState<boolean>(() => !hasBurnedSubtitles);
  const [renderJob, setRenderJob] = useState<MotionRenderJobStatus | null>(null);
  const [renderedOutput, setRenderedOutput] = useState<MotionRenderedOutput | null>(null);
  const [isPromoted, setIsPromoted] = useState(false);
  const [canRevert, setCanRevert] = useState(false);
  const [isPromoting, setIsPromoting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const pollTimerRef = useRef<number | null>(null);
  const playerRef = useRef<PlayerRef | null>(null);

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
    const folder = clip.session_folder;
    const clipIndex = clip.clip_index;
    if (!folder) return;

    let alive = true;
    stopPolling();
    setIsLoadingState(true);
    setPlanError(null);
    setDisabledIds({});

    fetchClipMotionState(folder, clipIndex)
      .then((state) => {
        if (!alive) return;
        setSpec(state.spec);
        setShowMotionCaptions(
          state.spec ? !state.spec.hideTalkingCaptions : !hasBurnedSubtitles
        );
        setRenderedOutput(state.rendered_output);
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
        // Fresh clip with no saved motion state yet
      })
      .finally(() => {
        if (alive) setIsLoadingState(false);
      });

    return () => {
      alive = false;
    };
  }, [clip.session_folder, clip.clip_index, hasBurnedSubtitles, startPollingJob, stopPolling]);

  // Build effective spec passed to both <Player> and backend renderer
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
      setDisabledIds({});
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

  return (
    <div className="space-y-5">
      {/* Intro + Generate Controls */}
      <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="font-headline text-sm font-bold text-white">Motion Graphic Hybrid</h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Gabung video asli + teks belakang kepala + explainer full-screen sesuai konteks topik.
            </p>
          </div>
          {planMeta && (
            <span className="rounded-lg border border-white/10 bg-black/40 px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-slate-300">
              {planMeta.plan_source === 'ai_director' ? 'AI Director' : 'Mode Cepat'} · {planMeta.footage_tone.tone}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            disabled={isLoadingState || isPlanning || isRendering}
            onClick={() => handlePlan(true)}
            className="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-violet-500 px-4 text-xs font-bold text-white transition-colors hover:bg-violet-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isPlanning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            <span>{spec ? 'Susun Ulang via AI' : 'Buat Rencana Motion AI'}</span>
          </button>

          <button
            type="button"
            disabled={isLoadingState || isPlanning || isRendering}
            onClick={() => handlePlan(false)}
            className="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Zap className="h-4 w-4 text-amber-400" />
            <span>Template Instan (Tanpa LLM)</span>
          </button>
        </div>

        {isLoadingState && (
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-violet-400" />
            <span>Memuat rencana motion tersimpan...</span>
          </div>
        )}

        {planError && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{planError}</span>
          </div>
        )}
      </div>

      {/* Live Preview + Theme + Scene Controls */}
      {effectiveSpec && spec && (
        <>
          {/* Live Remotion Player Preview */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className={LABEL_CLS}>Live Preview Interaktif (30fps)</span>
              <span className="font-mono text-[11px] text-slate-400">
                {effectiveSpec.scenes.length} scene aktif
              </span>
            </div>
            <div className="mx-auto w-full max-w-[300px] overflow-hidden rounded-2xl border border-white/15 bg-black shadow-2xl">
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
              <p className="text-center text-[11px] text-slate-400">
                Masking rambut hook otomatis diproses saat klik Render (butuh ~15–20 detik).
              </p>
            )}
          </div>

          {/* 5 Semantic Context Themes */}
          <div className="space-y-2">
            <span className={LABEL_CLS}>Tema Warna (Sesuai Konteks Konten)</span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {THEME_LIST.map((t) => {
                const active = spec.theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleThemeChange(t.id)}
                    className={`flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                      active
                        ? 'border-violet-400 bg-violet-500/15 text-white'
                        : 'border-white/10 bg-[#0a0a0f] text-slate-300 hover:border-white/20 hover:text-white'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-white/20"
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

          {/* Scene List & Quick Inline Edits */}
          <div className="space-y-2.5">
            <span className={LABEL_CLS}>Daftar Scene ({spec.scenes.length})</span>
            <div className="space-y-2">
              {spec.scenes.map((sc, idx) => {
                const isExplainer = sc.kind === 'explainer';
                const isDisabled = isExplainer && Boolean(disabledIds[sc.id]);
                const headline = isExplainer ? getExplainerHeadline(sc) : null;

                return (
                  <div
                    key={sc.id}
                    className={`space-y-2.5 rounded-xl border p-3 transition-opacity ${
                      isDisabled
                        ? 'border-white/5 bg-white/[0.01] opacity-55'
                        : 'border-white/10 bg-[#0c0c13]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-200">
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
                          className="cursor-pointer rounded-md border border-white/10 bg-white/5 px-2 py-1 font-mono text-[11px] text-slate-300 transition-colors hover:border-violet-400/50 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                        >
                          {formatRange(sc.startMs, sc.endMs)}
                        </button>
                        {isExplainer && (
                          <button
                            type="button"
                            onClick={() =>
                              setDisabledIds((prev) => ({ ...prev, [sc.id]: !prev[sc.id] }))
                            }
                            aria-label={isDisabled ? 'Aktifkan scene explainer' : 'Matikan scene explainer'}
                            className="flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
                          >
                            {isDisabled ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                          </button>
                        )}
                      </div>
                    </div>

                    {!isExplainer && sc.behindHeadTitle && (
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={sc.behindHeadTitle.eyebrow || ''}
                          onChange={(e) => handleHookTitleEdit(sc.id, 'eyebrow', e.target.value)}
                          placeholder="Eyebrow (mis. ANALOGI)"
                          className={INPUT_CLS}
                          aria-label="Teks kecil hook"
                        />
                        <input
                          type="text"
                          value={sc.behindHeadTitle.title}
                          onChange={(e) => handleHookTitleEdit(sc.id, 'title', e.target.value)}
                          placeholder="Judul besar (1 kata)"
                          className={INPUT_CLS}
                          aria-label="Judul besar belakang kepala"
                        />
                      </div>
                    )}

                    {isExplainer && !isDisabled && headline && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={headline.primary}
                            onChange={(e) => handleExplainerEdit(sc.id, 'primary', e.target.value)}
                            placeholder="Judul utama"
                            className={INPUT_CLS}
                            aria-label="Judul scene explainer"
                          />
                          <input
                            type="text"
                            value={headline.secondary}
                            onChange={(e) => handleExplainerEdit(sc.id, 'secondary', e.target.value)}
                            placeholder="Kata highlight"
                            className={INPUT_CLS}
                            aria-label="Highlight scene explainer"
                          />
                        </div>

                        {sc.payload.archetype === 'pill_stack' && (
                          <div className="space-y-1.5">
                            {sc.payload.items.map((item, itemIdx) => (
                              <input
                                key={`${sc.id}-pill-${itemIdx}`}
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
                                aria-label={`Poin ${itemIdx + 1} explainer`}
                              />
                            ))}
                          </div>
                        )}

                        {sc.payload.archetype === 'metric_counter' && (
                          <div className="space-y-1.5">
                            <div className="grid grid-cols-4 gap-2">
                              <input
                                type="text"
                                value={sc.payload.prefix || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  handleExplainerPayload(sc.id, (p) =>
                                    p.archetype === 'metric_counter' ? { ...p, prefix: val } : p
                                  );
                                }}
                                placeholder="Prefix"
                                className={INPUT_CLS}
                                aria-label="Prefix angka counter"
                              />
                              <input
                                type="number"
                                value={sc.payload.valueFrom}
                                onChange={(e) => {
                                  const num = Number(e.target.value);
                                  if (!Number.isFinite(num)) return;
                                  handleExplainerPayload(sc.id, (p) =>
                                    p.archetype === 'metric_counter' ? { ...p, valueFrom: num } : p
                                  );
                                }}
                                placeholder="Dari"
                                className={INPUT_CLS}
                                aria-label="Nilai awal counter"
                              />
                              <input
                                type="number"
                                value={sc.payload.valueTo}
                                onChange={(e) => {
                                  const num = Number(e.target.value);
                                  if (!Number.isFinite(num)) return;
                                  handleExplainerPayload(sc.id, (p) =>
                                    p.archetype === 'metric_counter' ? { ...p, valueTo: num } : p
                                  );
                                }}
                                placeholder="Ke"
                                className={INPUT_CLS}
                                aria-label="Nilai akhir counter"
                              />
                              <input
                                type="text"
                                value={sc.payload.suffix || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  handleExplainerPayload(sc.id, (p) =>
                                    p.archetype === 'metric_counter' ? { ...p, suffix: val } : p
                                  );
                                }}
                                placeholder="Suffix"
                                className={INPUT_CLS}
                                aria-label="Suffix angka counter"
                              />
                            </div>
                            <input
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
                              aria-label="Caption bawah counter"
                            />
                          </div>
                        )}

                        {sc.payload.archetype === 'process_cycle' && (
                          <div className="space-y-1.5">
                            {sc.payload.steps.map((step, stepIdx) => (
                              <div key={`${sc.id}-step-${stepIdx}`} className="grid grid-cols-3 gap-2">
                                <input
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
                                  placeholder={`Badge #${stepIdx + 1}`}
                                  className={INPUT_CLS}
                                  aria-label={`Badge langkah ${stepIdx + 1}`}
                                />
                                <input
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
                                  className={`${INPUT_CLS} col-span-2`}
                                  aria-label={`Label langkah ${stepIdx + 1}`}
                                />
                              </div>
                            ))}
                          </div>
                        )}

                        {sc.payload.archetype === 'surface_vs_depth' && (
                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={sc.payload.surfaceTitle}
                              onChange={(e) => {
                                const val = e.target.value.toUpperCase();
                                handleExplainerPayload(sc.id, (p) =>
                                  p.archetype === 'surface_vs_depth' ? { ...p, surfaceTitle: val } : p
                                );
                              }}
                              placeholder="Teks luar (surface)"
                              className={INPUT_CLS}
                              aria-label="Teks permukaan"
                            />
                            <input
                              type="text"
                              value={sc.payload.depthLabel}
                              onChange={(e) => {
                                const val = e.target.value.toUpperCase();
                                handleExplainerPayload(sc.id, (p) =>
                                  p.archetype === 'surface_vs_depth' ? { ...p, depthLabel: val } : p
                                );
                              }}
                              placeholder="Label dalam (depth)"
                              className={INPUT_CLS}
                              aria-label="Label kedalaman"
                            />
                          </div>
                        )}

                        {sc.payload.archetype === 'metaphor_stage' && (
                          <div className="grid grid-cols-2 gap-2">
                            <input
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
                              aria-label="Status sebelum analogi"
                            />
                            <input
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
                              aria-label="Status sesudah analogi"
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Export Motion MP4 Controls */}
          <div className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={LABEL_CLS}>Export Motion MP4</span>
              <div className="inline-flex rounded-xl border border-white/10 bg-[#0a0a0f] p-0.5">
                {(['fast', 'final'] as const).map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={isRendering}
                    onClick={() => setQuality(q)}
                    className={`min-h-[34px] cursor-pointer rounded-lg px-3 text-[11px] font-bold transition-colors ${
                      quality === q
                        ? 'bg-violet-500 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {q === 'fast' ? 'Fast 720p' : 'Final 1080p'}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={prepareHookMask}
                disabled={isRendering}
                onChange={(e) => setPrepareHookMask(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-[#0a0a0f] accent-violet-500"
              />
              <span>Aktifkan masking kepala hook (Text-Behind-Person, khusus 3–5 detik awal)</span>
            </label>

            <label className="flex cursor-pointer items-center gap-2.5 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={showMotionCaptions}
                disabled={isRendering}
                onChange={(e) => setShowMotionCaptions(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-[#0a0a0f] accent-violet-500"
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
                className="flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-xs font-bold text-slate-950 transition-colors hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isRendering ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
                <span>{isRendering ? 'Sedang Merender Motion MP4...' : 'Render Motion Hybrid MP4'}</span>
              </button>

              {isRendering && renderJob && (
                <button
                  type="button"
                  disabled={isCancelling}
                  onClick={handleCancelRender}
                  className="flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 text-xs font-bold text-rose-200 transition-colors hover:bg-rose-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isCancelling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Square className="h-3.5 w-3.5 fill-current" />}
                  <span>Batalkan</span>
                </button>
              )}
            </div>

            {renderJob && (
              <div className="space-y-2 rounded-xl border border-white/10 bg-[#0a0a0f] p-3">
                <div className="flex items-center justify-between text-xs">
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
                  <p className="text-xs text-rose-300">{renderJob.error}</p>
                )}
              </div>
            )}

            {renderedOutput && !isRendering && (
              <div className="space-y-2.5 rounded-xl border border-white/10 bg-[#0a0a0f] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    {isPromoted ? 'Aktif sebagai Klip Utama' : 'Hasil Motion MP4 Tersedia'}
                  </span>
                  {renderedOutput.size_bytes > 0 && (
                    <span className="font-mono text-[11px] text-slate-400">
                      {(renderedOutput.size_bytes / (1024 * 1024)).toFixed(1)} MB
                    </span>
                  )}
                </div>

                {renderedOutput.is_stale && (
                  <p className="text-[11px] text-amber-300">
                    Klip dasar sudah diubah setelah render terakhir — disarankan render ulang sebelum promosi.
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isPromoting}
                    onClick={() => handlePromote(false)}
                    className="inline-flex min-h-[40px] flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-violet-500 px-3 text-xs font-bold text-white transition-colors hover:bg-violet-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isPromoting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                    <span>{isPromoted ? 'Perbarui Klip Utama' : 'Jadikan Klip Utama'}</span>
                  </button>

                  <a
                    href={renderedOutput.url}
                    download={renderedOutput.filename || 'motion-hybrid.mp4'}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/10 bg-white/10 px-3 text-xs font-bold text-white no-underline hover:bg-white/20"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Unduh MP4
                  </a>

                  {canRevert && (
                    <button
                      type="button"
                      disabled={isPromoting}
                      onClick={() => handlePromote(true)}
                      className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 text-xs font-semibold text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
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
