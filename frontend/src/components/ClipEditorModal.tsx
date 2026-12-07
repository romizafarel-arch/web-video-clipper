import { useState, useEffect, useRef, useCallback, lazy, Suspense, type FC, type ChangeEvent, type ReactNode } from 'react';
import {
  X,
  Play,
  Pause,
  RotateCcw,
  Scissors,
  Plus,
  Trash2,
  AlertCircle,
  Type,
  RefreshCw,
  Save,
  Download,
  ChevronsLeft,
  ChevronsRight,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from './ui/dialog';
import type {
  Campaign,
  CutRange,
  EditableClip,
  EditClipResponse,
  SubtitleCue,
  FramingMode,
  GamingLayout,
  ScoreBreakdown,
  SubtitleStyle,
} from '../types';
import { editClip } from '../lib/api';
import { TranscriptCutEditor } from './TranscriptCutEditor';
import { ClipTimeline } from './ClipTimeline';
import ScoreBreakdownPanel from './ScoreBreakdownPanel';
import { PublishStudioTab } from './PublishStudioTab';

const MotionHybridTab = lazy(() =>
  import('./MotionHybridTab').then((m) => ({ default: m.MotionHybridTab }))
);
import { parseVTT, formatTimeDisplay } from '../lib/vtt';
import { VisualPresetPicker } from './VisualPresetPicker';
import { FontFamilyPicker } from './FontFamilyPicker';
import { LiveSubtitleOverlay } from './LiveSubtitleOverlay';
import { normalizePresetId } from '../lib/textPresets';
import { getDefaultFontForPreset } from '../lib/fontFamilyLibrary';

type EditorTab = 'trim' | 'subtitle' | 'framing' | 'motion' | 'export' | 'publish';

const TABS: Array<{ id: EditorTab; label: string }> = [
  { id: 'trim', label: 'Trim' },
  { id: 'subtitle', label: 'Subtitle' },
  { id: 'framing', label: 'Framing' },
  { id: 'motion', label: 'Motion' },
  { id: 'export', label: 'Ekspor' },
  { id: 'publish', label: 'Publish' },
];

const FRAMING_OPTIONS: Array<{ id: FramingMode; label: string; hint: string }> = [
  { id: 'podcast', label: 'Podcast Multi', hint: 'Kamera ikut pembicara aktif' },
  { id: 'dual', label: 'Dual Wajah', hint: 'Layar dibagi 2, atas dan bawah' },
  { id: 'single', label: 'Single Face', hint: 'Kunci 1 wajah' },
  { id: 'center', label: 'Center Crop', hint: 'Potong tengah, tanpa deteksi' },
  { id: 'gaming', label: 'Gaming 2-Layer', hint: 'Facecam dan gameplay' },
];

const ASPECT_OPTIONS = ['9:16', '1:1', '16:9'];

const LABEL = 'font-mono text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400';
const FIELD =
  'w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-[#0a0a0f] border border-white/10 text-white text-sm focus:border-violet-500 focus:outline-none';
const SECONDARY_BTN =
  'min-h-[44px] px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 hover:text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 disabled:opacity-50 disabled:cursor-not-allowed';

const cssAspect = (ratio?: string) => {
  const [w, h] = (ratio || '9:16').split(':').map(Number);
  return w > 0 && h > 0 ? `${w} / ${h}` : '9 / 16';
};

const fileNameOf = (url: string) => url.split('?')[0].split('/').pop() || 'klip.mp4';

export interface ClipEditorProps {
  clip: EditableClip;
  onClipSaved: (updatedClip: EditClipResponse['clip']) => void;
  /** 'workspace' renders inline in the Studio; 'modal' is the compact dialog body. */
  layout: 'workspace' | 'modal';
  /** Modal only: closes the dialog after a successful save and powers the cancel button. */
  onClose?: () => void;
  /** Workspace only: clip list shown to the left of the stage. */
  rail?: ReactNode;
  scoreBreakdown?: ScoreBreakdown | null;
  score?: number | null;
  activeCampaign?: Campaign | null;
  onVideoUrlUpdated?: (newWebUrl: string, sizeBytes?: number) => void;
  onDirtyChange?: (changeCount: number) => void;
  onBusyChange?: (busy: boolean) => void;
}

export const ClipEditor: FC<ClipEditorProps> = ({
  clip,
  onClipSaved,
  layout,
  onClose,
  rail,
  scoreBreakdown,
  score,
  activeCampaign,
  onVideoUrlUpdated,
  onDirtyChange,
  onBusyChange,
}) => {
  const [startTime, setStartTime] = useState<number>(() => clip.start_time ?? 0);
  const [endTime, setEndTime] = useState<number>(() => clip.end_time ?? (clip.start_time ? clip.start_time + 15 : 15));
  const [aspectRatio, setAspectRatio] = useState<string>(() => clip.aspect_ratio || '9:16');
  const [framingMode, setFramingMode] = useState<FramingMode>(() => clip.framing_mode || 'podcast');
  const [gamingPreset, setGamingPreset] = useState<string>(() => clip.gaming_preset || 'auto');
  const [gamingLayout, setGamingLayout] = useState<GamingLayout>(() => clip.gaming_layout || 'cam_top');
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>(() =>
    clip.subtitle_style && clip.subtitle_style !== 'none' ? clip.subtitle_style : 'karaoke'
  );
  const [fontFamily, setFontFamily] = useState<string>(() =>
    clip.font_family || getDefaultFontForPreset(normalizePresetId(clip.subtitle_style))
  );
  const [burnSubtitles, setBurnSubtitles] = useState<boolean>(() => clip.subtitle_style !== 'none');
  const [title, setTitle] = useState<string>(() => clip.title || `Klip #${clip.clip_index || 1}`);

  const [cues, setCues] = useState<SubtitleCue[]>([]);
  const [loadedVttUrl, setLoadedVttUrl] = useState<string | null>(null);
  const loadingVtt = Boolean(clip.vtt_url) && loadedVttUrl !== clip.vtt_url;
  const [showCues, setShowCues] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<EditorTab>('trim');
  const [motionTabMounted, setMotionTabMounted] = useState<boolean>(false);
  const [cutRanges, setCutRanges] = useState<CutRange[]>([]);

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [videoDuration, setVideoDuration] = useState<number>(0);

  const [isRendering, setIsRendering] = useState<boolean>(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [bgmPreviewOverride, setBgmPreviewOverride] = useState<{ baseUrl: string; url: string } | null>(null);
  const previewVideoUrl =
    bgmPreviewOverride && bgmPreviewOverride.baseUrl === clip.web_url
      ? bgmPreviewOverride.url
      : clip.web_url;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playRangeTimerRef = useRef<number | null>(null);
  const [cuesBaseline, setCuesBaseline] = useState<string>('[]');
  const [initial] = useState(() => ({
    startTime,
    endTime,
    aspectRatio,
    framingMode,
    gamingPreset,
    gamingLayout,
    subtitleStyle,
    fontFamily,
    burnSubtitles,
    title,
  }));

  const origStart = clip.start_time ?? 0;
  const origEnd = clip.end_time ?? 15;

  const serializeCues = (list: SubtitleCue[]) => JSON.stringify(list.map((c) => [c.start, c.end, c.text]));

  useEffect(() => {
    const vttUrl = clip.vtt_url;
    if (!vttUrl) return;

    let isMounted = true;
    fetch(vttUrl)
      .then((res) => {
        if (!res.ok) throw new Error('VTT file not found');
        return res.text();
      })
      .then((vttContent) => {
        if (!isMounted) return;
        const parsed = parseVTT(vttContent);
        setCuesBaseline(serializeCues(parsed));
        setCues(parsed);
      })
      .catch((err) => {
        console.warn('Gagal memuat subtitle VTT:', err);
        if (isMounted) setCues([]);
      })
      .finally(() => {
        if (isMounted) setLoadedVttUrl(vttUrl);
      });

    return () => {
      isMounted = false;
      if (playRangeTimerRef.current) {
        window.clearTimeout(playRangeTimerRef.current);
        playRangeTimerRef.current = null;
      }
    };
  }, [clip.vtt_url]);

  useEffect(() => {
    onBusyChange?.(isRendering);
  }, [isRendering, onBusyChange]);

  const handleTimeUpdate = () => {
    if (videoRef.current) setCurrentTime(videoRef.current.currentTime);
  };

  const handleLoadedMetadata = () => {
    if (videoRef.current) setVideoDuration(videoRef.current.duration || 0);
  };

  const togglePlay = () => {
    if (!videoRef.current) return;
    if (isPlaying) {
      videoRef.current.pause();
      setIsPlaying(false);
    } else {
      void videoRef.current.play();
      setIsPlaying(true);
    }
  };

  const seekBy = (delta: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.min(Math.max(0, video.currentTime + delta), video.duration || Infinity);
  };

  const handlePlayRange = useCallback(() => {
    if (!videoRef.current) return;

    if (playRangeTimerRef.current) {
      window.clearTimeout(playRangeTimerRef.current);
      playRangeTimerRef.current = null;
    }

    // The preview video starts at origStart, so the edited range is offset by it.
    const relStart = Math.max(0, startTime - origStart);
    const relEnd = Math.min(videoDuration > 0 ? videoDuration : 9999, endTime - origStart);
    const playDuration = Math.max(0.5, relEnd - relStart);

    videoRef.current.currentTime = relStart;
    void videoRef.current.play();
    setIsPlaying(true);

    playRangeTimerRef.current = window.setTimeout(() => {
      if (videoRef.current) {
        videoRef.current.pause();
        setIsPlaying(false);
      }
    }, playDuration * 1000);
  }, [startTime, endTime, origStart, videoDuration]);

  const handleSetStartToCurrent = () => {
    if (!videoRef.current) return;
    const currentInSource = origStart + videoRef.current.currentTime;
    const newStart = Math.max(0, Math.min(currentInSource, endTime - 0.5));
    setStartTime(Number(newStart.toFixed(1)));
    toast.info(`Titik mulai diset ke ${newStart.toFixed(1)}s`);
  };

  const handleSetEndToCurrent = () => {
    if (!videoRef.current) return;
    const currentInSource = origStart + videoRef.current.currentTime;
    const newEnd = Math.max(startTime + 0.5, currentInSource);
    setEndTime(Number(newEnd.toFixed(1)));
    toast.info(`Titik selesai diset ke ${newEnd.toFixed(1)}s`);
  };

  const handleResetTiming = () => {
    setStartTime(origStart);
    setEndTime(origEnd);
    if (videoRef.current) videoRef.current.currentTime = 0;
    toast.info('Rentang waktu dikembalikan ke posisi asal.');
  };

  const handleUpdateCueText = (id: string, text: string) => {
    setCues((prev) => prev.map((cue) => (cue.id === id ? { ...cue, text } : cue)));
  };

  const handleUpdateCueTiming = (id: string, field: 'start' | 'end', value: number) => {
    setCues((prev) =>
      prev.map((cue) => (cue.id === id ? { ...cue, [field]: Math.max(0, Number(value.toFixed(2))) } : cue))
    );
  };

  const handleDeleteCue = (id: string) => {
    setCues((prev) => prev.filter((cue) => cue.id !== id));
  };

  const handleAddCue = () => {
    const currentRelTime = videoRef.current ? videoRef.current.currentTime : 0;
    const newCue: SubtitleCue = {
      id: `cue-${Date.now()}`,
      start: Number(currentRelTime.toFixed(2)),
      end: Number((currentRelTime + 2).toFixed(2)),
      text: 'Teks subtitle baru',
    };
    setCues((prev) => [...prev, newCue].sort((a, b) => a.start - b.start));
  };

  const handleSeekToCue = (cueStart: number) => {
    if (videoRef.current) {
      videoRef.current.currentTime = cueStart;
      videoRef.current.pause();
      setIsPlaying(false);
    }
  };

  const handleSaveAndRender = async () => {
    if (endTime <= startTime) {
      toast.error('Waktu selesai harus lebih besar dari waktu mulai.');
      return;
    }

    const duration = endTime - startTime;
    if (duration < 0.5) {
      toast.error('Durasi klip minimal 0.5 detik.');
      return;
    }

    const hasCuts = cutRanges.length > 0;
    const removed = cutRanges.reduce((sum, r) => sum + (r.end - r.start), 0);
    if (hasCuts && duration - removed < 0.5) {
      toast.error('Potongan transkrip terlalu banyak: sisa video kurang dari 0.5 detik.');
      return;
    }

    setIsRendering(true);
    setRenderError(null);

    try {
      const cuePayload = cues.map((c) => ({
        start: Number(c.start.toFixed(3)),
        end: Number(c.end.toFixed(3)),
        text: c.text.trim(),
      }));
      const payload = {
        session_folder: clip.session_folder,
        clip_index: clip.clip_index,
        start_time: Number(startTime.toFixed(2)),
        end_time: Number(endTime.toFixed(2)),
        aspect_ratio: aspectRatio,
        framing_mode: framingMode,
        gaming_preset: framingMode === 'gaming' ? gamingPreset : undefined,
        gaming_layout: framingMode === 'gaming' ? gamingLayout : undefined,
        subtitle_style: burnSubtitles ? subtitleStyle : 'none',
        font_family: burnSubtitles ? fontFamily : undefined,
        burn_subtitles: burnSubtitles,
        title: title.trim() || clip.title,
        // With transcript cuts the server rebuilds subtitles from word timing; cue timings
        // from the previous render would be out of sync, so they are not sent.
        cut_ranges: hasCuts
          ? cutRanges.map((r) => ({ start: Number(r.start.toFixed(3)), end: Number(r.end.toFixed(3)) }))
          : undefined,
        segments: hasCuts ? undefined : cuePayload,
        subtitles: hasCuts ? undefined : cuePayload,
      };

      const res = await editClip(payload);
      if (res.success && res.clip) {
        toast.success(`Klip #${clip.clip_index} berhasil dirender ulang.`);
        onClipSaved(res.clip);
        onClose?.();
      } else {
        throw new Error('Server tidak mengembalikan hasil klip yang valid.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Terjadi kesalahan saat merender.';
      setRenderError(msg);
      toast.error(msg);
    } finally {
      setIsRendering(false);
    }
  };

  const currentDuration = Math.max(0, endTime - startTime);
  const isValidTiming = endTime > startTime && currentDuration >= 0.5;

  const hasSubtitleStyleChanges =
    burnSubtitles !== initial.burnSubtitles ||
    subtitleStyle !== initial.subtitleStyle ||
    fontFamily !== initial.fontFamily;
  const hasSubtitleTextChanges = serializeCues(cues) !== cuesBaseline;

  const changes: string[] = [];
  if (startTime !== initial.startTime || endTime !== initial.endTime) changes.push('Trim');
  if (cutRanges.length > 0) changes.push(`Potong transkrip (${cutRanges.length})`);
  if (hasSubtitleStyleChanges) changes.push('Gaya subtitle');
  if (hasSubtitleTextChanges) changes.push('Teks subtitle');
  if (
    aspectRatio !== initial.aspectRatio ||
    framingMode !== initial.framingMode ||
    gamingPreset !== initial.gamingPreset ||
    gamingLayout !== initial.gamingLayout
  ) {
    changes.push('Framing');
  }
  if (title !== initial.title) changes.push('Judul');

  const changeCount = changes.length;
  const showLiveSubtitleOverlay =
    burnSubtitles &&
    subtitleStyle !== 'none' &&
    (!initial.burnSubtitles || hasSubtitleStyleChanges || hasSubtitleTextChanges);
  useEffect(() => {
    onDirtyChange?.(changeCount);
  }, [changeCount, onDirtyChange]);

  const activeCueText =
    cues.find((c) => currentTime >= c.start && currentTime <= c.end)?.text ||
    cues[0]?.text ||
    title ||
    'Pratinjau Subtitle';

  const stage = (
    <div className="flex min-w-0 flex-col items-center gap-4">
      <div className="flex flex-wrap justify-center gap-2">
        <span className={`${LABEL} rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5`}>{aspectRatio}</span>
        <span className={`${LABEL} rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5`}>
          {FRAMING_OPTIONS.find((f) => f.id === framingMode)?.label}
        </span>
        <span className={`${LABEL} rounded-full border border-violet-500/40 bg-violet-500/10 px-3 py-1.5 !text-violet-200`}>
          {burnSubtitles ? subtitleStyle : 'Tanpa subtitle'}
        </span>
      </div>

      <div className="rounded-[28px] bg-[radial-gradient(closest-side,rgba(139,92,246,0.18),transparent)] p-3.5">
        <div
          className="@container [container-type:inline-size] relative mx-auto max-w-full overflow-hidden rounded-[20px] border border-white/12 bg-black shadow-[0_30px_80px_rgba(0,0,0,0.6)]"
          style={{ aspectRatio: cssAspect(clip.aspect_ratio), height: 'min(52vh, 500px)' }}
        >
          <video
            ref={videoRef}
            src={previewVideoUrl}
            playsInline
            preload="metadata"
            className="h-full w-full object-contain"
            onTimeUpdate={handleTimeUpdate}
            onLoadedMetadata={handleLoadedMetadata}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
          />

          <button
            type="button"
            onClick={togglePlay}
            className="absolute inset-0 z-10 flex cursor-pointer items-center justify-center bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-500"
            aria-label={isPlaying ? 'Jeda video' : 'Putar video'}
          >
            {!isPlaying && (
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-violet-500 text-white shadow-xl">
                <Play className="ml-0.5 h-6 w-6 fill-white" />
              </span>
            )}
          </button>

          <div className="absolute bottom-2 left-2 z-20 rounded bg-black/80 px-2 py-0.5 font-mono text-[11px] text-white/90">
            {formatTimeDisplay(currentTime)} / {formatTimeDisplay(videoDuration)}
          </div>

          {showLiveSubtitleOverlay && (
            <LiveSubtitleOverlay
              style={subtitleStyle}
              fontFamily={fontFamily}
              text={activeCueText}
              currentTime={currentTime}
              duration={videoDuration || 15}
              isPlaying={isPlaying}
              position="bottom"
              aspectRatio={clip.aspect_ratio || '9:16'}
              framingMode={clip.framing_mode || 'podcast'}
              gamingLayout={clip.gaming_layout}
            />
          )}
        </div>
      </div>

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => seekBy(-5)}
          className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-200 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          aria-label="Mundur 5 detik"
        >
          <ChevronsLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={togglePlay}
          className="flex h-[52px] w-[52px] cursor-pointer items-center justify-center rounded-full bg-violet-500 text-white shadow-[0_8px_24px_rgba(139,92,246,0.45)] transition-colors hover:bg-violet-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
          aria-label={isPlaying ? 'Jeda' : 'Putar'}
        >
          {isPlaying ? <Pause className="h-5 w-5 fill-white" /> : <Play className="ml-0.5 h-5 w-5 fill-white" />}
        </button>
        <button
          type="button"
          onClick={() => seekBy(5)}
          className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-white/10 bg-white/5 text-slate-200 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          aria-label="Maju 5 detik"
        >
          <ChevronsRight className="h-4 w-4" />
        </button>
        <button type="button" onClick={handlePlayRange} className={SECONDARY_BTN} title="Putar hanya rentang yang dipilih">
          <RotateCcw className="h-3.5 w-3.5" />
          Putar rentang
        </button>
      </div>

      <section
        aria-label="Timeline klip"
        className="w-full max-w-[880px] space-y-3 rounded-2xl border border-white/10 bg-[rgba(21,21,32,0.65)] p-4"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className={LABEL}>Timeline · geser handle untuk trim</span>
          {!isValidTiming && (
            <span className="flex items-center gap-1 text-xs text-rose-400">
              <AlertCircle className="h-3.5 w-3.5" />
              Rentang tidak valid (min 0.5s)
            </span>
          )}
        </div>
        <ClipTimeline
          min={Math.max(0, Math.floor(origStart - 30))}
          max={Math.ceil(origEnd + 60)}
          start={startTime}
          end={endTime}
          origStart={origStart}
          origEnd={origEnd}
          playhead={origStart + currentTime}
          cuts={cutRanges}
          onChange={(s, e) => {
            setStartTime(s);
            setEndTime(e);
          }}
        />
      </section>

      {(scoreBreakdown || (typeof score === 'number' && score > 0)) && (
        <section
          aria-label="Skor klip"
          className="flex w-full max-w-[880px] flex-wrap items-start gap-3 rounded-2xl border border-white/10 bg-[rgba(21,21,32,0.65)] p-3"
        >
          {typeof score === 'number' && score > 0 && (
            <span className="rounded-xl bg-gradient-to-br from-violet-500 to-violet-700 px-3 py-2 font-mono text-2xl font-bold leading-none text-white">
              {Math.round(score)}
            </span>
          )}
          <div className="min-w-[240px] flex-1">
            {scoreBreakdown ? (
              <ScoreBreakdownPanel breakdown={scoreBreakdown} />
            ) : (
              <p className="py-1 text-xs text-slate-400">Skor viral klip ini.</p>
            )}
          </div>
        </section>
      )}
    </div>
  );

  const tabBar = (
    <div
      role="tablist"
      aria-label="Bagian edit"
      className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-[#0a0a0f] p-1 sm:grid-cols-6"
    >
      {TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          id={`clip-tab-${t.id}`}
          aria-selected={activeTab === t.id}
          aria-controls={`clip-panel-${t.id}`}
          onClick={() => {
            if (t.id === 'motion') {
              setMotionTabMounted(true);
              if (playRangeTimerRef.current) {
                window.clearTimeout(playRangeTimerRef.current);
                playRangeTimerRef.current = null;
              }
              if (videoRef.current && !videoRef.current.paused) {
                videoRef.current.pause();
                setIsPlaying(false);
              }
            }
            setActiveTab(t.id);
          }}
          className={`min-h-[44px] rounded-lg px-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
            activeTab === t.id
              ? 'bg-violet-600 font-bold text-white hover:bg-violet-700'
              : 'font-semibold text-slate-300 hover:bg-white/5 hover:text-white'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );

  const trimPanel = (
    <div
      role="tabpanel"
      id="clip-panel-trim"
      aria-labelledby="clip-tab-trim"
      className={activeTab === 'trim' ? 'space-y-5' : 'hidden'}
    >
      <div className="space-y-1.5">
        <label htmlFor="clip-title" className={LABEL}>
          Judul klip
        </label>
        <input
          id="clip-title"
          type="text"
          value={title}
          onChange={(e: ChangeEvent<HTMLInputElement>) => setTitle(e.target.value)}
          className={FIELD}
          placeholder="Judul klip shorts..."
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <label htmlFor="start-time-input" className={LABEL}>
            Mulai (detik)
          </label>
          <input
            id="start-time-input"
            type="number"
            step="0.1"
            min="0"
            value={startTime}
            onChange={(e: ChangeEvent<HTMLInputElement>) =>
              setStartTime(Number((parseFloat(e.target.value) || 0).toFixed(1)))
            }
            className={`${FIELD} font-mono`}
          />
        </div>
        <div className="space-y-1.5">
          <label htmlFor="end-time-input" className={LABEL}>
            Selesai (detik)
          </label>
          <input
            id="end-time-input"
            type="number"
            step="0.1"
            min="0.5"
            value={endTime}
            onChange={(e: ChangeEvent<HTMLInputElement>) =>
              setEndTime(Number((parseFloat(e.target.value) || 0).toFixed(1)))
            }
            className={`${FIELD} font-mono`}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={handleSetStartToCurrent} className={SECONDARY_BTN}>
          Mulai dari playhead
        </button>
        <button type="button" onClick={handleSetEndToCurrent} className={SECONDARY_BTN}>
          Selesai dari playhead
        </button>
      </div>

      <button
        type="button"
        onClick={handleResetTiming}
        className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-400 transition-colors hover:text-white"
      >
        <RotateCcw className="h-3 w-3" />
        Reset ke waktu asal ({origStart.toFixed(1)}s – {origEnd.toFixed(1)}s)
      </button>

      <div className="space-y-2 border-t border-white/10 pt-4">
        <h3 className={LABEL}>Potong lewat transkrip</h3>
        {/* Kept mounted so deletions survive tab switches. */}
        <TranscriptCutEditor
          key={`${clip.session_folder}-${clip.clip_index}`}
          sessionFolder={clip.session_folder}
          clipIndex={clip.clip_index}
          startTime={startTime}
          endTime={endTime}
          onRangesChange={setCutRanges}
        />
      </div>
    </div>
  );

  const subtitlePanel = (
    <div
      role="tabpanel"
      id="clip-panel-subtitle"
      aria-labelledby="clip-tab-subtitle"
      className={activeTab === 'subtitle' ? 'space-y-5' : 'hidden'}
    >
      <label className="flex cursor-pointer select-none items-center justify-between rounded-xl border border-white/10 bg-[rgba(21,21,32,0.65)] px-3.5 py-3">
        <span className="text-[13px] font-semibold text-white">Bakar subtitle ke video</span>
        <input
          type="checkbox"
          checked={burnSubtitles}
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            const checked = e.target.checked;
            setBurnSubtitles(checked);
            if (!checked) setSubtitleStyle('none');
            else if (subtitleStyle === 'none') setSubtitleStyle('hormozi');
          }}
          className="h-[18px] w-[18px] cursor-pointer rounded accent-violet-500"
        />
      </label>

      {burnSubtitles && (
        <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.02] p-3">
          <VisualPresetPicker
            selectedStyle={subtitleStyle}
            onSelectPreset={(st) => {
              if (st === 'none') {
                setBurnSubtitles(false);
                setSubtitleStyle('none');
              } else {
                setBurnSubtitles(true);
                setSubtitleStyle(st);
              }
            }}
            showDisableOption={true}
            compact={true}
          />
          {subtitleStyle !== 'none' && (
            <div className="border-t border-white/10 pt-3">
              <FontFamilyPicker
                selectedFont={fontFamily}
                onSelectFont={setFontFamily}
                presetDefaultFont={getDefaultFontForPreset(normalizePresetId(subtitleStyle))}
                compact={true}
              />
            </div>
          )}
        </div>
      )}

      <div className="space-y-3 border-t border-white/10 pt-4">
        <button
          type="button"
          onClick={() => setShowCues((v) => !v)}
          aria-expanded={showCues}
          className="flex w-full cursor-pointer items-center justify-between text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
        >
          <span className={LABEL}>Teks subtitle ({cues.length} baris)</span>
          <span className="text-xs font-semibold text-violet-300">{showCues ? 'Tutup' : 'Edit'}</span>
        </button>

        {showCues && (
          <div className="space-y-3">
            {cutRanges.length > 0 && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                Ada potongan transkrip, jadi subtitle dibuat ulang dari kata-kata asli. Edit baris di sini tidak dipakai.
              </p>
            )}
            <button type="button" onClick={handleAddCue} className={SECONDARY_BTN}>
              <Plus className="h-3.5 w-3.5" />
              Tambah baris
            </button>

            {loadingVtt ? (
              <div className="flex flex-col items-center gap-3 py-10 text-slate-400">
                <RefreshCw className="h-6 w-6 animate-spin text-violet-400" />
                <p className="text-xs">Memuat berkas subtitle VTT...</p>
              </div>
            ) : cues.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-white/5 py-8 text-center">
                <Type className="h-7 w-7 text-slate-500" />
                <p className="px-4 text-xs text-slate-400">Belum ada baris subtitle untuk klip ini.</p>
              </div>
            ) : (
              <div className="max-h-[380px] space-y-3 overflow-y-auto pr-1">
                {cues.map((cue, idx) => (
                  <div
                    key={cue.id || idx}
                    className="space-y-2 rounded-xl border border-white/10 bg-white/[0.02] p-3 transition-colors hover:border-violet-500/30"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-bold text-violet-300">#{idx + 1}</span>
                      <div className="flex items-center gap-2 text-xs">
                        <input
                          type="number"
                          step="0.05"
                          min="0"
                          value={cue.start}
                          onChange={(e: ChangeEvent<HTMLInputElement>) =>
                            handleUpdateCueTiming(cue.id, 'start', parseFloat(e.target.value) || 0)
                          }
                          className="w-16 rounded border border-white/10 bg-black/40 px-1.5 py-0.5 text-right font-mono text-[11px] text-white"
                          aria-label={`Waktu mulai subtitle #${idx + 1}`}
                        />
                        <span className="text-slate-600">→</span>
                        <input
                          type="number"
                          step="0.05"
                          min="0"
                          value={cue.end}
                          onChange={(e: ChangeEvent<HTMLInputElement>) =>
                            handleUpdateCueTiming(cue.id, 'end', parseFloat(e.target.value) || 0)
                          }
                          className="w-16 rounded border border-white/10 bg-black/40 px-1.5 py-0.5 text-right font-mono text-[11px] text-white"
                          aria-label={`Waktu akhir subtitle #${idx + 1}`}
                        />
                        <button
                          type="button"
                          onClick={() => handleSeekToCue(cue.start)}
                          className="cursor-pointer rounded bg-white/5 px-2 py-0.5 text-[11px] text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
                          title="Lompat video ke detik ini"
                        >
                          Lompat
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteCue(cue.id)}
                          className="cursor-pointer rounded p-1 text-rose-400 transition-colors hover:bg-rose-500/10 hover:text-rose-300"
                          aria-label={`Hapus baris subtitle #${idx + 1}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <textarea
                      rows={2}
                      value={cue.text}
                      onChange={(e: ChangeEvent<HTMLTextAreaElement>) => handleUpdateCueText(cue.id, e.target.value)}
                      className="w-full resize-none rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-xs text-white focus:border-violet-500 focus:outline-none"
                      placeholder="Ketik teks subtitle..."
                      aria-label={`Teks subtitle baris #${idx + 1}`}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );

  const framingPanel = (
    <div
      role="tabpanel"
      id="clip-panel-framing"
      aria-labelledby="clip-tab-framing"
      className={activeTab === 'framing' ? 'space-y-5' : 'hidden'}
    >
      <fieldset className="space-y-2">
        <legend className={`${LABEL} mb-2`}>Rasio render</legend>
        <div className="flex gap-0.5 rounded-xl border border-white/10 bg-[#0a0a0f] p-[3px]">
          {ASPECT_OPTIONS.map((ratio) => (
            <button
              key={ratio}
              type="button"
              aria-pressed={aspectRatio === ratio}
              onClick={() => setAspectRatio(ratio)}
              className={`min-h-[40px] flex-1 cursor-pointer rounded-[9px] text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                aspectRatio === ratio
                  ? 'bg-violet-500 font-bold text-white'
                  : 'text-slate-400 hover:bg-white/5 hover:text-white'
              }`}
            >
              {ratio}
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className={`${LABEL} mb-2`}>Mode framing</legend>
        {FRAMING_OPTIONS.map((opt) => (
          <label
            key={opt.id}
            className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-3 transition-colors ${
              framingMode === opt.id
                ? 'border-2 border-violet-500 bg-violet-500/10'
                : 'border-white/10 bg-[rgba(21,21,32,0.65)] hover:bg-white/[0.06]'
            }`}
          >
            <input
              type="radio"
              name="framing-mode"
              checked={framingMode === opt.id}
              onChange={() => setFramingMode(opt.id)}
              className="accent-violet-500"
            />
            <span className="flex flex-col">
              <span className="text-[13px] font-semibold text-white">{opt.label}</span>
              <span className="text-xs text-slate-400">{opt.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {framingMode === 'gaming' && (
        <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">
          <div className="space-y-1.5">
            <span className="text-xs font-semibold text-slate-300">Susunan layout 9:16</span>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Susunan Layout Gaming">
              {(
                [
                  { id: 'cam_top', label: 'Facecam atas', hint: '' },
                  { id: 'cam_bottom', label: 'Gameplay atas', hint: 'Facecam bawah (klasik)' },
                ] as Array<{ id: GamingLayout; label: string; hint: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={gamingLayout === opt.id}
                  onClick={() => setGamingLayout(opt.id)}
                  className={`min-h-[44px] cursor-pointer rounded-lg border p-2 text-left transition-all ${
                    gamingLayout === opt.id
                      ? 'border-fuchsia-500 bg-fuchsia-950/50 text-white ring-1 ring-fuchsia-500/50'
                      : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <div className="truncate text-xs font-bold">{opt.label}</div>
                  {opt.hint && <div className="truncate text-[11px] font-medium text-slate-400">{opt.hint}</div>}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="gaming-preset-select" className="text-xs font-semibold text-slate-300">
              Posisi webcam di video sumber
            </label>
            <select
              id="gaming-preset-select"
              value={gamingPreset}
              onChange={(e: ChangeEvent<HTMLSelectElement>) => setGamingPreset(e.target.value)}
              className={FIELD}
            >
              <option value="auto">Deteksi otomatis (AI)</option>
              <option value="clean_2layer_bottom_right">Clean 2-Layer (kanan bawah)</option>
              <option value="clean_2layer_bottom_left">Clean 2-Layer (kiri bawah)</option>
              <option value="clean_2layer_top_right">Clean 2-Layer (kanan atas)</option>
              <option value="clean_2layer_top_left">Clean 2-Layer (kiri atas)</option>
              <option value="discord_top_cam_bottom_right">Discord 3-Layer (squad atas + webcam kanan bawah)</option>
            </select>
          </div>
        </div>
      )}
    </div>
  );

  const exportPanel = (
    <div
      role="tabpanel"
      id="clip-panel-export"
      aria-labelledby="clip-tab-export"
      className={activeTab === 'export' ? 'space-y-5' : 'hidden'}
    >
      <div className="space-y-2 rounded-xl border border-white/10 bg-[rgba(21,21,32,0.65)] p-3.5">
        <span className={LABEL}>Yang akan dirender</span>
        {changes.length === 0 ? (
          <p className="text-xs text-slate-400">Belum ada perubahan. Klip dirender ulang dengan pengaturan yang sama.</p>
        ) : (
          <ul className="space-y-1 text-xs text-slate-200">
            {changes.map((c) => (
              <li key={c} className="flex items-center gap-2">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" aria-hidden="true" />
                {c}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <span className={LABEL}>Unduh</span>
        <a
          href={previewVideoUrl}
          download={fileNameOf(previewVideoUrl)}
          className={`${SECONDARY_BTN} no-underline`}
        >
          <Download className="h-3.5 w-3.5" />
          Unduh MP4 versi sekarang
        </a>
        {clip.session_folder && (
          <a
            href={`/api/sessions/${encodeURIComponent(clip.session_folder)}/zip`}
            download={`${clip.session_folder}_clips.zip`}
            className={`${SECONDARY_BTN} no-underline`}
          >
            <Download className="h-3.5 w-3.5" />
            Unduh semua klip sesi (ZIP)
          </a>
        )}
        <p className="text-xs text-slate-400">Render ulang dulu agar perubahan ikut masuk ke file unduhan.</p>
      </div>
    </div>
  );

  const motionPanel = (
    <div
      role="tabpanel"
      id="clip-panel-motion"
      aria-labelledby="clip-tab-motion"
      className={activeTab === 'motion' ? 'space-y-4' : 'hidden'}
    >
      {motionTabMounted && (
        <Suspense
          fallback={
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 text-center text-xs text-slate-400">
              Memuat Motion Hybrid Studio...
            </div>
          }
        >
          <MotionHybridTab
            clip={clip}
            isActive={activeTab === 'motion'}
            onVideoUrlUpdated={(newUrl, sizeBytes) => {
              setBgmPreviewOverride({ baseUrl: clip.web_url, url: newUrl });
              if (videoRef.current) {
                videoRef.current.pause();
                videoRef.current.load();
              }
              onVideoUrlUpdated?.(newUrl, sizeBytes);
            }}
          />
        </Suspense>
      )}
    </div>
  );

  const publishPanel = (
    <div
      role="tabpanel"
      id="clip-panel-publish"
      aria-labelledby="clip-tab-publish"
      className={activeTab === 'publish' ? 'space-y-4' : 'hidden'}
    >
      <PublishStudioTab
        clip={clip}
        clipTitle={title}
        activeCampaign={activeCampaign}
        onVideoUrlUpdated={(newUrl, sizeBytes) => {
          setBgmPreviewOverride({ baseUrl: clip.web_url, url: newUrl });
          if (videoRef.current) {
            videoRef.current.pause();
            videoRef.current.load();
          }
          onVideoUrlUpdated?.(newUrl, sizeBytes);
        }}
      />
    </div>
  );

  const isMainRenderTab =
    activeTab === 'trim' || activeTab === 'subtitle' || activeTab === 'framing' || activeTab === 'export';

  const renderBar = isMainRenderTab ? (
    <div className="space-y-2 border-t border-white/10 bg-[#0c0c14]/95 px-4 py-3 backdrop-blur-md">
      {renderError && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span className="truncate">{renderError}</span>
        </div>
      )}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1 text-xs text-slate-300">
          {isRendering ? (
            <span className="flex items-center gap-2 font-medium text-violet-300">
              <RefreshCw aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin" />
              Memotong video dan membakar subtitle...
            </span>
          ) : changeCount > 0 ? (
            <span className="flex items-center gap-2 text-amber-300">
              <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" aria-hidden="true" />
              {changeCount} perubahan belum dirender
            </span>
          ) : (
            <span>Klip akan menggantikan arsip lama.</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              disabled={isRendering}
              className={`${SECONDARY_BTN} flex-1 sm:flex-none`}
            >
              Batal
            </button>
          )}
          <button
            type="button"
            onClick={handleSaveAndRender}
            disabled={isRendering || !isValidTiming}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-violet-600 px-5 text-xs font-bold text-white shadow-lg shadow-violet-600/25 transition-colors hover:bg-violet-700 active:bg-violet-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:opacity-50 sm:flex-none"
          >
            {isRendering ? (
              <RefreshCw aria-hidden="true" className="h-4 w-4 animate-spin" />
            ) : (
              <Save aria-hidden="true" className="h-4 w-4" />
            )}
            <span>{isRendering ? 'Merender...' : 'Simpan & render ulang'}</span>
          </button>
        </div>
      </div>
    </div>
  ) : changeCount > 0 ? (
    <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/10 bg-[#0c0c14]/95 px-4 py-3 backdrop-blur-md">
      <span className="flex items-center gap-2 text-xs text-amber-200">
        <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" aria-hidden="true" />
        {changeCount} perubahan Trim/Subtitle/Framing belum dirender.
      </span>
      <button
        type="button"
        onClick={() => setActiveTab('export')}
        className={SECONDARY_BTN}
      >
        Ke tab Ekspor
      </button>
    </div>
  ) : null;

  const inspectorBody = (
    <div className="space-y-5 p-4">
      {tabBar}
      {trimPanel}
      {subtitlePanel}
      {framingPanel}
      {motionPanel}
      {exportPanel}
      {publishPanel}
    </div>
  );

  if (layout === 'modal') {
    return (
      <>
        <div className="grid flex-1 grid-cols-1 gap-6 overflow-y-auto p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_420px]">
          {stage}
          <div className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.02]">{inspectorBody}</div>
        </div>
        {renderBar}
      </>
    );
  }

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-0">
      {rail}
      <main className="min-w-0 flex-1 px-0 py-2 lg:sticky lg:top-[84px] lg:px-7">{stage}</main>
      <aside
        aria-label="Inspector klip"
        className="flex max-h-none w-full flex-col rounded-2xl border border-white/10 bg-[rgba(21,21,32,0.35)] lg:w-[420px] lg:shrink-0 lg:rounded-none lg:border-y-0 lg:border-r-0 lg:border-l"
      >
        <div className="min-h-0 flex-1">{inspectorBody}</div>
        <div className="sticky bottom-0 z-30">{renderBar}</div>
      </aside>
    </div>
  );
};

export interface ClipEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  clip: EditableClip | null;
  activeCampaign?: Campaign | null;
  onClipSaved: (updatedClip: EditClipResponse['clip']) => void;
  onVideoUrlUpdated?: (newWebUrl: string, sizeBytes?: number) => void;
}

export const ClipEditorModal: FC<ClipEditorModalProps> = ({
  isOpen,
  onClose,
  clip,
  activeCampaign,
  onClipSaved,
  onVideoUrlUpdated,
}) => {
  const [busy, setBusy] = useState(false);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && !busy && onClose()}>
      {clip && (
        <DialogContent
          className="flex max-h-[92dvh] w-[calc(100vw-1rem)] max-w-6xl flex-col gap-0 overflow-hidden rounded-2xl border border-white/10 bg-[#0c0c14] p-0 shadow-2xl sm:w-[calc(100vw-2rem)] sm:max-w-6xl"
          showCloseButton={false}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !busy) {
              e.preventDefault();
              onClose();
            }
          }}
        >
          <DialogHeader className="flex flex-row items-center justify-between gap-3 border-b border-white/10 bg-white/[0.02] px-4 py-3 sm:px-6 sm:py-4">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-violet-500/30 bg-violet-600/20">
                <Scissors aria-hidden="true" className="h-5 w-5 text-violet-300" />
              </div>
              <div className="min-w-0 flex-1">
                <DialogTitle className="flex flex-wrap items-center gap-2 font-['Sora'] text-base font-bold text-white sm:text-lg">
                  Editor Klip #{clip.clip_index}
                  <span className="rounded-full border border-violet-500/30 bg-violet-500/20 px-2.5 py-0.5 font-mono text-xs font-normal text-violet-200">
                    {clip.aspect_ratio || '9:16'}
                  </span>
                </DialogTitle>
                <p className="truncate text-xs text-slate-400">
                  Atur trim, subtitle, framing, dan motion, lalu render ulang.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="flex h-[44px] min-h-[44px] w-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-zinc-500 bg-white/5 p-2.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:opacity-50"
              aria-label="Tutup editor klip"
            >
              <X aria-hidden="true" className="h-4 w-4" />
            </button>
          </DialogHeader>
          <ClipEditor
            layout="modal"
            clip={clip}
            activeCampaign={activeCampaign}
            onClipSaved={onClipSaved}
            onVideoUrlUpdated={onVideoUrlUpdated}
            onClose={onClose}
            onBusyChange={setBusy}
            score={clip.score}
          />
        </DialogContent>
      )}
    </Dialog>
  );
};
