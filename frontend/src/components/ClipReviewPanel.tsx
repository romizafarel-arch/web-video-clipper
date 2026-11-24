import { useMemo, useState, type FC } from 'react';
import { Play, Sparkles, Trash2, Wand2, AlertTriangle } from 'lucide-react';
import type { ReviewHighlight, SessionAnalysis } from '../types';
import { getSessionSourceUrl } from '../lib/api';
import { Button } from './ui/button';
import { Card } from './ui/card';

const MAX_PICKS = 10;
const DEFAULT_PICKS = 3;

const formatTime = (sec: number): string => {
  const total = Math.max(0, Math.floor(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
};

interface ReviewCardProps {
  highlight: ReviewHighlight;
  sourceUrl: string;
  checked: boolean;
  checkDisabled: boolean;
  isPreviewing: boolean;
  onToggle: () => void;
  onPreview: () => void;
}

const ReviewCard: FC<ReviewCardProps> = ({
  highlight,
  sourceUrl,
  checked,
  checkDisabled,
  isPreviewing,
  onToggle,
  onPreview,
}) => {
  const hasScore = typeof highlight.score === 'number' && highlight.score > 0;
  const duration = Math.max(0, highlight.end_time - highlight.start_time);
  const title = highlight.title || `Kandidat #${highlight.index + 1}`;

  return (
    <div
      className={`rounded-xl border bg-[#0d0d14] overflow-hidden flex flex-col transition-colors ${
        checked ? 'border-violet-500/60' : 'border-white/10 hover:border-white/20'
      }`}
    >
      <div className="relative aspect-video bg-black/80 overflow-hidden">
        {isPreviewing ? (
          // Only the previewed card mounts a decoder; the source is the full video, seeked to this clip.
          <video
            src={`${sourceUrl}#t=${highlight.start_time},${highlight.end_time}`}
            controls
            autoPlay
            playsInline
            preload="metadata"
            className="absolute inset-0 w-full h-full object-contain bg-black"
          />
        ) : (
          <button
            type="button"
            onClick={onPreview}
            aria-label={`Putar pratinjau ${title}`}
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-950 text-zinc-500 hover:text-zinc-300 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          >
            <span className="w-11 h-11 rounded-full bg-violet-600/90 text-white flex items-center justify-center shadow-lg">
              <Play className="w-5 h-5 ml-0.5 fill-white" />
            </span>
            <span className="font-mono text-xs">
              {formatTime(highlight.start_time)} - {formatTime(highlight.end_time)}
            </span>
          </button>
        )}

        {hasScore && !isPreviewing && (
          <div className="absolute top-2 left-2 px-2.5 py-1 rounded-full bg-emerald-500/90 text-white text-xs font-bold flex items-center gap-1.5 shadow-md font-mono pointer-events-none">
            <Sparkles className="w-3 h-3" />
            Score {highlight.score}
          </div>
        )}
      </div>

      <div className="p-3.5 flex-1 flex flex-col gap-2.5">
        <label
          htmlFor={`review-pick-${highlight.index}`}
          className={`flex items-start gap-2.5 select-none ${checkDisabled && !checked ? 'opacity-50' : 'cursor-pointer'}`}
        >
          <input
            id={`review-pick-${highlight.index}`}
            type="checkbox"
            checked={checked}
            disabled={checkDisabled && !checked}
            onChange={onToggle}
            className="w-4 h-4 mt-0.5 rounded border-zinc-700 bg-zinc-900 accent-violet-600 focus-visible:ring-2 focus-visible:ring-violet-500 cursor-pointer shrink-0"
          />
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-white leading-tight line-clamp-2" title={title}>
              {title}
            </span>
            <span className="block text-[11px] font-mono text-zinc-400 mt-1">
              {formatTime(highlight.start_time)} - {formatTime(highlight.end_time)} · {Math.round(duration)} dtk
            </span>
          </span>
        </label>

        {highlight.excerpt && (
          <p className="text-xs text-zinc-400 italic leading-relaxed line-clamp-3" title={highlight.excerpt}>
            "{highlight.excerpt}"
          </p>
        )}
      </div>
    </div>
  );
};

interface ClipReviewPanelProps {
  analysis: SessionAnalysis;
  isBusy: boolean;
  onRender: (highlightIndexes: number[]) => void;
  onDiscard: () => void;
}

export const ClipReviewPanel: FC<ClipReviewPanelProps> = ({ analysis, isBusy, onRender, onDiscard }) => {
  const ranked = useMemo(
    () => [...analysis.highlights].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)),
    [analysis.highlights]
  );
  const [selected, setSelected] = useState<Set<number>>(
    () => new Set(ranked.slice(0, Math.min(analysis.num_clips ?? DEFAULT_PICKS, MAX_PICKS)).map((h) => h.index))
  );
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);

  const sourceUrl = getSessionSourceUrl(analysis.folder_name);
  const atLimit = selected.size >= MAX_PICKS;
  const canRender = analysis.source_available && selected.size > 0 && !isBusy;

  const toggle = (index: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else if (next.size < MAX_PICKS) next.add(index);
      return next;
    });
  };

  return (
    <Card className="border border-white/[0.08] bg-[#12121A] text-zinc-100 shadow-md rounded-2xl w-full max-w-full overflow-clip">
      <div className="p-3 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="font-headline text-lg sm:text-xl font-bold text-white">Pilih klip yang mau dirender</h2>
            <p className="text-xs sm:text-sm text-zinc-400 mt-1">
              AI menemukan {ranked.length} kandidat. Putar pratinjau, lalu centang yang dipakai. Belum ada yang dirender.
            </p>
          </div>
          <span className="font-mono text-xs text-zinc-400">
            {selected.size} dari {ranked.length} dipilih
          </span>
        </div>

        {!analysis.source_available && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 text-xs sm:text-sm text-amber-200"
          >
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>Video sumber sesi ini sudah dihapus, jadi klip tidak bisa dirender. Analisis ulang videonya.</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
          {ranked.map((h) => (
            <ReviewCard
              key={h.index}
              highlight={h}
              sourceUrl={sourceUrl}
              checked={selected.has(h.index)}
              checkDisabled={atLimit}
              isPreviewing={previewIndex === h.index}
              onToggle={() => toggle(h.index)}
              onPreview={() => setPreviewIndex(h.index)}
            />
          ))}
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 pt-3 border-t border-white/10">
          <Button
            type="button"
            variant="outline"
            onClick={onDiscard}
            disabled={isBusy}
            className="min-h-[44px] gap-2 text-zinc-300 hover:text-white cursor-pointer"
          >
            <Trash2 className="w-4 h-4" />
            <span>Buang sesi ini</span>
          </Button>
          <Button
            type="button"
            onClick={() => onRender([...selected].sort((a, b) => a - b))}
            disabled={!canRender}
            className="btn-shine min-h-[48px] gap-2.5 rounded-xl text-white font-bold cursor-pointer shadow-lg shadow-violet-900/30 disabled:opacity-50 disabled:pointer-events-none"
          >
            {isBusy ? (
              <>
                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span>Memulai render...</span>
              </>
            ) : (
              <>
                <Wand2 className="w-5 h-5" />
                <span>Render {selected.size} klip terpilih</span>
              </>
            )}
          </Button>
        </div>
      </div>
    </Card>
  );
};
