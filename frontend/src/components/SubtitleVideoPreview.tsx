import { useState, useRef, useEffect, useCallback, type FC } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Type,
  Film,
  Volume2,
  VolumeX,
  Mic,
} from 'lucide-react';
import type { SubtitleStyle, FramingMode, GamingLayout, SubtitleFontSizeScale } from '../types';
import { LiveSubtitleOverlay } from './LiveSubtitleOverlay';
import { normalizePresetId, getTextPreset } from '../lib/textPresets';
import {
  getIllustrationTranscript,
  resolveSyncedIllustrationCues,
  getActiveWordFromCues,
} from '../lib/illustrationTranscript';

export interface SubtitleVideoPreviewProps {
  subtitleStyle: SubtitleStyle;
  activeFont: string;
  aspectRatio: string;
  previewText: string;
  onPreviewTextChange: (text: string) => void;
  framingMode?: FramingMode;
  gamingLayout?: GamingLayout;
  sampleVideoUrl?: string;
  fontSizeScale?: SubtitleFontSizeScale | number;
}

const QUICK_HOOK_SUGGESTIONS = [
  'KONTEN VIRAL HARI INI',
  'RAHASIA BESAR DI VIDEO INI',
  'CARA CEPAT CUAN DARI TIKTOK',
  'JANGAN SKIP TIPS PENTING INI',
];

export const getIllustrationVideoUrl = (
  aspectRatio: string,
  framingMode: FramingMode = 'podcast'
): string => {
  if (aspectRatio === '16:9') {
    return '/videos/preview-16-9.mp4';
  }
  if (aspectRatio === '1:1') {
    return '/videos/preview-1-1.mp4';
  }
  // 9:16 vertical presets: each framing mode uses distinct matching footage
  switch (framingMode) {
    case 'dual':
      return '/videos/preview-9-16-dual.mp4';
    case 'gaming':
      return '/videos/preview-9-16-gaming.mp4';
    case 'single':
      return '/videos/preview-9-16-single.mp4';
    case 'center':
      return '/videos/preview-9-16-center.mp4';
    case 'podcast':
    default:
      return '/videos/preview-9-16-podcast.mp4';
  }
};

export const SubtitleVideoPreview: FC<SubtitleVideoPreviewProps> = ({
  subtitleStyle,
  activeFont,
  aspectRatio,
  previewText,
  onPreviewTextChange,
  framingMode = 'podcast',
  gamingLayout = 'cam_top',
  sampleVideoUrl,
  fontSizeScale = 'medium',
}) => {
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(6);
  const [isMuted, setIsMuted] = useState<boolean>(true);
  const [videoLoaded, setVideoLoaded] = useState<boolean>(false);
  const [hasVideoError, setHasVideoError] = useState<boolean>(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastTimeRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(isPlaying);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  const resolvedVideoUrl = sampleVideoUrl || getIllustrationVideoUrl(aspectRatio, framingMode);
  const activeTranscript = getIllustrationTranscript(aspectRatio, framingMode);

  const presetId = normalizePresetId(subtitleStyle);
  const activePreset = getTextPreset(presetId);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (videoRef.current) {
        videoRef.current.muted = next;
        if (!next) {
          videoRef.current.volume = 1;
          void videoRef.current.play().catch(() => {});
        }
      }
      return next;
    });
  }, []);

  // Reset playback state only when switching to a different preview video source.
  useEffect(() => {
    setHasVideoError(false);
    setVideoLoaded(false);
    setCurrentTime(0);
    if (videoRef.current) {
      videoRef.current.currentTime = 0;
      if (isPlayingRef.current) {
        void videoRef.current.play().catch(() => {});
      }
    }
  }, [resolvedVideoUrl]);

  const togglePlayPause = useCallback(() => {
    if (videoRef.current && videoLoaded && !hasVideoError) {
      if (videoRef.current.paused) {
        void videoRef.current.play().catch(() => {});
        setIsPlaying(true);
      } else {
        videoRef.current.pause();
        setIsPlaying(false);
      }
    } else {
      setIsPlaying((prev) => !prev);
    }
  }, [videoLoaded, hasVideoError]);

  const handleReset = useCallback(() => {
    if (videoRef.current && videoLoaded && !hasVideoError) {
      videoRef.current.currentTime = 0;
      void videoRef.current.play().catch(() => {});
      setIsPlaying(true);
    }
    setCurrentTime(0);
  }, [videoLoaded, hasVideoError]);

  const handleTimeUpdate = useCallback(() => {
    if (videoRef.current) {
      setCurrentTime(videoRef.current.currentTime);
    }
  }, []);

  const handleLoadedMetadata = useCallback(() => {
    if (videoRef.current) {
      const dur = videoRef.current.duration;
      if (dur && !isNaN(dur) && isFinite(dur)) {
        setDuration(dur);
      }
      setVideoLoaded(true);
      setHasVideoError(false);
      if (isPlaying) {
        void videoRef.current.play().catch(() => {});
      }
    }
  }, [isPlaying]);

  const handleVideoError = useCallback(() => {
    setHasVideoError(true);
    setVideoLoaded(false);
  }, []);

  // Fallback animation ticker if video fails or is unsupported
  useEffect(() => {
    if (videoLoaded && !hasVideoError) return;

    let animId: number;
    lastTimeRef.current = performance.now();

    const loop = (now: number) => {
      const delta = (now - lastTimeRef.current) / 1000;
      lastTimeRef.current = now;

      if (isPlaying) {
        setCurrentTime((prev) => {
          const next = prev + delta;
          return next >= duration ? 0 : next;
        });
      }
      animId = requestAnimationFrame(loop);
    };

    animId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(animId);
  }, [isPlaying, duration, videoLoaded, hasVideoError]);

  const aspectClass =
    aspectRatio === '9:16'
      ? 'aspect-[9/16] h-[340px] sm:h-[400px] md:h-[440px] lg:h-[min(60dvh,600px)] max-h-[62vh] w-auto max-w-full'
      : aspectRatio === '1:1'
      ? 'aspect-square h-[280px] sm:h-[340px] md:h-[380px] lg:h-[min(50dvh,360px)] max-h-[55vh] w-auto max-w-full'
      : 'aspect-video w-full max-w-[560px] h-auto max-h-[360px]';

  const formatBadgeLabel =
    aspectRatio === '9:16'
      ? framingMode === 'dual'
        ? '9:16 Dual Wajah'
        : framingMode === 'gaming'
        ? gamingLayout === 'cam_bottom'
          ? '9:16 Gaming · Cam Bawah'
          : '9:16 Gaming · Cam Atas'
        : framingMode === 'single'
        ? '9:16 Single Face'
        : framingMode === 'center'
        ? '9:16 Center Crop'
        : '9:16 Podcast Multi'
      : aspectRatio === '1:1'
      ? '1:1 Persegi'
      : '16:9 Lanskap';

  const supportsSyncedTranscript = !sampleVideoUrl;
  const syncedCues = supportsSyncedTranscript
    ? resolveSyncedIllustrationCues(previewText, aspectRatio, framingMode)
    : null;
  const isSpeechTranscript =
    supportsSyncedTranscript &&
    previewText.trim().toLowerCase() === activeTranscript.text.toLowerCase();

  let activeWord = '';
  let wordIndexDisplay = 0;
  let totalWordsDisplay = 0;

  if (syncedCues) {
    const active = getActiveWordFromCues(syncedCues, currentTime);
    totalWordsDisplay = Math.max(1, active.words.length);
    wordIndexDisplay = active.activeWordIndex + 1;
    activeWord = active.activeWord;
  } else {
    const words = previewText.trim().split(/\s+/).filter(Boolean);
    totalWordsDisplay = Math.max(1, words.length);
    const idx = Math.min(
      totalWordsDisplay - 1,
      Math.floor((currentTime / Math.max(0.1, duration)) * totalWordsDisplay)
    );
    wordIndexDisplay = idx + 1;
    activeWord = words[idx] || '';
  }

  return (
    <div className="space-y-3">
      {/* Main Video Monitor Stage */}
      <div className="relative w-full rounded-2xl bg-[#07070b] border border-zinc-800/90 overflow-hidden flex flex-col items-center justify-center p-3 sm:p-4 gap-3 select-none">
        {/* Top Status & Controls Bar (in-flow so it never overlaps faces on mobile or desktop) */}
        <div className="w-full flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="text-xs font-mono font-semibold px-2.5 py-1 rounded-md bg-zinc-900 text-zinc-200 border border-zinc-800 flex items-center gap-1.5">
              <span
                className={`w-2 h-2 rounded-full ${
                  isPlaying ? 'bg-emerald-400' : 'bg-zinc-500'
                }`}
                aria-hidden="true"
              />
              <span>{isPlaying ? 'Diputar' : 'Dijeda'}</span>
            </span>

            {subtitleStyle !== 'none' && isSpeechTranscript && (
              <span className="hidden lg:inline-flex text-xs font-mono px-2 py-1 rounded-md bg-emerald-950/80 text-emerald-300 border border-emerald-500/40 items-center gap-1">
                <Mic className="w-3 h-3 text-emerald-400" />
                <span>Audio Sinkron</span>
              </span>
            )}

            {subtitleStyle !== 'none' && activePreset && (
              <span className="hidden md:inline-flex text-xs font-mono px-2 py-1 rounded-md bg-violet-950/70 text-violet-200 border border-violet-700/60">
                {activePreset.name}
              </span>
            )}

            {subtitleStyle !== 'none' && activeWord && (
              <span className="hidden sm:inline-flex text-xs font-mono px-2 py-1 rounded-md bg-zinc-900 text-amber-300 border border-zinc-800">
                Kata {wordIndexDisplay}/{totalWordsDisplay}: &quot;{activeWord}&quot;
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-mono font-medium px-2.5 py-1.5 rounded-md bg-zinc-950 text-zinc-200 border border-zinc-800">
              {formatBadgeLabel}
            </span>
          </div>
        </div>

        <div
          className={`@container [container-type:inline-size] relative ${aspectClass} rounded-2xl overflow-hidden border border-zinc-800 bg-black flex items-center justify-center transition-all duration-300 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500`}
          onClick={togglePlayPause}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') {
              e.preventDefault();
              togglePlayPause();
            }
          }}
          aria-label="Klik untuk putar atau jeda pratinjau video animasi subtitle"
        >
          <video
            ref={videoRef}
            key={resolvedVideoUrl}
            src={resolvedVideoUrl}
            playsInline
            loop
            muted={isMuted}
            autoPlay
            onTimeUpdate={handleTimeUpdate}
            onLoadedMetadata={handleLoadedMetadata}
            onError={handleVideoError}
            className="w-full h-full object-contain bg-black select-none pointer-events-none transition-all duration-200"
          />

          {/* Loading State while switching preview clip */}
          {!videoLoaded && !hasVideoError && (
            <div className="absolute inset-0 flex items-center justify-center bg-zinc-950/80 z-10 pointer-events-none">
              <span className="text-xs font-mono text-zinc-300">Memuat pratinjau...</span>
            </div>
          )}

          {/* Fallback Display if Video Fails to Load */}
          {hasVideoError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-zinc-950 p-4 text-center z-10 pointer-events-none">
              <Film className="w-8 h-8 text-zinc-400 mb-2" />
              <p className="text-xs font-semibold text-zinc-200">Video pratinjau gagal dimuat</p>
              <p className="text-xs text-zinc-400 mt-1">Simulasi subtitle tetap aktif</p>
            </div>
          )}

          {subtitleStyle === 'none' ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center z-20 pointer-events-none bg-black/55">
              <Type className="w-5 h-5 text-zinc-300 mb-1.5" />
              <p className="text-xs font-bold text-zinc-100">Subtitle Dinonaktifkan</p>
              <p className="text-xs text-zinc-300 mt-0.5 max-w-[180px]">
                Video diproses bersih tanpa teks overlay
              </p>
            </div>
          ) : (
            <LiveSubtitleOverlay
              style={subtitleStyle}
              text={previewText.trim() || activeTranscript.text}
              fontFamily={activeFont}
              position="bottom"
              currentTime={currentTime}
              duration={duration}
              isPlaying={isPlaying}
              aspectRatio={aspectRatio}
              framingMode={framingMode}
              gamingLayout={gamingLayout}
              fontSizeScale={fontSizeScale}
            />
          )}

          {/* Pause overlay icon when paused */}
          {!isPlaying && (
            <div className="absolute inset-0 bg-black/40 flex items-center justify-center z-25 pointer-events-none">
              <div className="w-12 h-12 rounded-full bg-violet-600/90 text-white flex items-center justify-center ring-4 ring-white/15">
                <Play className="w-5 h-5 fill-white ml-0.5" />
              </div>
            </div>
          )}
        </div>

        <div className="w-full max-w-md pt-1 flex flex-wrap sm:flex-nowrap items-center justify-center gap-2">
          {/* Play/Pause Button */}
          <button
            type="button"
            onClick={togglePlayPause}
            aria-label={isPlaying ? 'Jeda video' : 'Putar video'}
            className="min-w-[44px] min-h-[44px] rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-200 hover:text-white border border-zinc-700/80 flex items-center justify-center cursor-pointer transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          >
            {isPlaying ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>

          {/* Replay Button */}
          <button
            type="button"
            onClick={handleReset}
            aria-label="Ulang dari awal"
            className="min-w-[44px] min-h-[44px] rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-200 hover:text-white border border-zinc-700/80 flex items-center justify-center cursor-pointer transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          {/* Sound Toggle (Mute / Unmute) */}
          <button
            type="button"
            onClick={toggleMute}
            aria-label={isMuted ? 'Nyalakan audio video' : 'Bisukan audio video'}
            className={`min-h-[44px] px-3 rounded-lg border flex items-center gap-1.5 cursor-pointer transition-colors shrink-0 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
              !isMuted
                ? 'bg-emerald-950/80 border-emerald-500 text-emerald-200 hover:bg-emerald-900/90'
                : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-200 hover:text-white border-zinc-700/80'
            }`}
            title={isMuted ? 'Nyalakan Suara Pembicara (Audio Asli)' : 'Bisukan Suara'}
          >
            {isMuted ? (
              <>
                <VolumeX className="w-4 h-4 text-zinc-400" />
                <span className="hidden sm:inline">Mute</span>
              </>
            ) : (
              <>
                <Volume2 className="w-4 h-4 text-emerald-400" />
                <span className="hidden sm:inline">Suara Nyala</span>
              </>
            )}
          </button>

          <div className="basis-full sm:basis-auto sm:flex-1 flex items-center gap-2.5 min-w-0 min-h-[44px]">
            <span className="text-xs font-mono text-zinc-400 w-10 text-right shrink-0">
              {currentTime.toFixed(1)}s
            </span>
            <input
              type="range"
              min={0}
              max={duration || 6}
              step={0.05}
              value={currentTime}
              onChange={(e) => {
                const val = parseFloat(e.target.value);
                setCurrentTime(val);
                if (videoRef.current && videoLoaded && !hasVideoError) {
                  videoRef.current.currentTime = val;
                }
              }}
              aria-label="Timeline seekbar video animasi"
              className="w-full accent-violet-500 h-2 bg-zinc-800 rounded-lg appearance-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            />
            <span className="text-xs font-mono text-zinc-400 w-10 shrink-0">
              {duration.toFixed(1)}s
            </span>
          </div>
        </div>
      </div>

      {/* Input Ubah Teks Pratinjau Cepat + Saran Hook */}
      {subtitleStyle !== 'none' && (
        <div className="space-y-2 px-0.5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <label
              htmlFor="preview-subtitle-input"
              className="text-xs sm:text-sm font-semibold text-zinc-200 shrink-0 flex items-center gap-1.5 cursor-pointer"
            >
              <Type className="w-3.5 h-3.5 text-cyan-400" />
              <span>Teks Pratinjau:</span>
            </label>
            <input
              id="preview-subtitle-input"
              type="text"
              value={previewText}
              onChange={(e) => onPreviewTextChange(e.target.value)}
              placeholder="Ketik teks untuk melihat animasinya..."
              className="min-h-[44px] px-3 text-xs sm:text-sm bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-100 placeholder-zinc-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:border-violet-500 w-full font-medium"
            />
          </div>

          {/* Quick Hook Suggestions Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            <span className="text-xs text-zinc-400 shrink-0">Pilihan Teks:</span>
            {supportsSyncedTranscript && (
              <button
                type="button"
                onClick={() => {
                  onPreviewTextChange(activeTranscript.text);
                  handleReset();
                }}
                className={`min-h-[44px] text-xs px-3 py-2 rounded-lg border transition-colors whitespace-nowrap cursor-pointer flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                  isSpeechTranscript
                    ? 'bg-emerald-950/80 border-emerald-500 text-emerald-200 font-bold'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:text-emerald-300 hover:border-emerald-700/60'
                }`}
                title="Gunakan transkrip asli omongan pembicara di video"
              >
                <Mic className="w-3.5 h-3.5 text-emerald-400" />
                <span>Transkrip Asli Video</span>
              </button>
            )}

            {QUICK_HOOK_SUGGESTIONS.map((hook) => (
              <button
                key={hook}
                type="button"
                onClick={() => {
                  onPreviewTextChange(hook);
                  handleReset();
                }}
                className={`min-h-[44px] text-xs px-3 py-2 rounded-lg border transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                  previewText === hook
                    ? 'bg-violet-950/60 border-violet-500 text-violet-100 font-semibold'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:text-zinc-100 hover:border-zinc-700'
                }`}
              >
                {hook}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
