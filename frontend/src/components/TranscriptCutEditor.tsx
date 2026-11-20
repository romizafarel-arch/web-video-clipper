import { useEffect, useMemo, useRef, useState, type FC } from 'react';
import { Eraser, RefreshCw, Undo2 } from 'lucide-react';
import { fetchClipTranscript } from '../lib/api';
import type { ClipTranscriptWord, CutRange } from '../types';

interface TranscriptCutEditorProps {
  sessionFolder: string;
  clipIndex: number;
  startTime: number;
  endTime: number;
  onRangesChange: (ranges: CutRange[]) => void;
}

/** Stable identity for a word across refetches with a different window. */
const keyOf = (w: ClipTranscriptWord): string => w.start.toFixed(3);

const wasCut = (w: ClipTranscriptWord, prior: CutRange[]): boolean => {
  const mid = (w.start + w.end) / 2;
  return prior.some((r) => mid >= r.start && mid <= r.end);
};

/** Merge neighbouring deleted words into single ranges. */
const toRanges = (words: ClipTranscriptWord[], deleted: Set<string>): CutRange[] => {
  const ranges: CutRange[] = [];
  let open: CutRange | null = null;
  for (const w of words) {
    if (deleted.has(keyOf(w))) {
      open = open ? { start: open.start, end: w.end } : { start: w.start, end: w.end };
    } else if (open) {
      ranges.push(open);
      open = null;
    }
  }
  if (open) ranges.push(open);
  return ranges;
};

export const TranscriptCutEditor: FC<TranscriptCutEditorProps> = ({
  sessionFolder,
  clipIndex,
  startTime,
  endTime,
  onRangesChange,
}) => {
  const [words, setWords] = useState<ClipTranscriptWord[]>([]);
  const [deleted, setDeleted] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasWordTimestamps, setHasWordTimestamps] = useState(true);
  const initializedRef = useRef(false);
  const lastClickedRef = useRef<number | null>(null);
  const onRangesChangeRef = useRef(onRangesChange);
  useEffect(() => {
    onRangesChangeRef.current = onRangesChange;
  }, [onRangesChange]);

  // Refetch (debounced) whenever the trimmer window changes.
  useEffect(() => {
    if (!(endTime > startTime)) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      fetchClipTranscript(sessionFolder, clipIndex, startTime, endTime, controller.signal)
        .then((res) => {
          setWords(res.words);
          setHasWordTimestamps(res.has_word_timestamps);
          setError(null);
          if (!initializedRef.current) {
            initializedRef.current = true;
            // Restore cuts that are already baked into the current render.
            setDeleted(new Set(res.words.filter((w) => wasCut(w, res.cut_ranges)).map(keyOf)));
          }
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setError(err instanceof Error ? err.message : 'Gagal memuat transkrip.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [sessionFolder, clipIndex, startTime, endTime]);

  const ranges = useMemo(() => toRanges(words, deleted), [words, deleted]);
  useEffect(() => {
    onRangesChangeRef.current(ranges);
  }, [ranges]);

  const removedSeconds = ranges.reduce((sum, r) => sum + (r.end - r.start), 0);
  const fillerCount = words.filter((w) => w.filler).length;
  const pendingFillers = words.filter((w) => w.filler && !deleted.has(keyOf(w))).length;

  const toggle = (idx: number, withRange: boolean) => {
    // Resolve the range now: the state updater runs later, after the ref is overwritten.
    const from = withRange && lastClickedRef.current !== null ? lastClickedRef.current : idx;
    const [lo, hi] = from < idx ? [from, idx] : [idx, from];
    setDeleted((prev) => {
      const next = new Set(prev);
      const target = !prev.has(keyOf(words[idx]));
      for (let i = lo; i <= hi; i++) {
        if (target) next.add(keyOf(words[i]));
        else next.delete(keyOf(words[i]));
      }
      return next;
    });
    lastClickedRef.current = idx;
  };

  const removeFillers = () => {
    setDeleted((prev) => {
      const next = new Set(prev);
      words.forEach((w) => {
        if (w.filler) next.add(keyOf(w));
      });
      return next;
    });
  };

  if (error) {
    return <p className="py-10 text-center text-xs text-rose-400">{error}</p>;
  }

  if (!loading && !hasWordTimestamps) {
    return (
      <p className="py-10 text-center text-xs text-slate-400 leading-relaxed">
        Transkrip klip ini tidak punya timestamp per kata, jadi pemotongan lewat teks belum tersedia.
        <br />
        Buat klip baru dengan transkriber Whisper untuk memakai fitur ini.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/10">
        <p className="text-xs text-slate-400">
          Klik kata untuk menghapusnya dari video. Shift+klik memilih rentang.
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={removeFillers}
            disabled={pendingFillers === 0}
            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-40 disabled:cursor-not-allowed text-amber-300 border border-amber-500/30 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <Eraser className="w-3.5 h-3.5" />
            <span>Hapus filler ({pendingFillers}/{fillerCount})</span>
          </button>
          <button
            type="button"
            onClick={() => setDeleted(new Set())}
            disabled={deleted.size === 0}
            className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed text-slate-300 border border-white/10 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>Pulihkan semua</span>
          </button>
        </div>
      </div>

      {loading && words.length === 0 ? (
        <div className="py-12 flex flex-col items-center gap-3 text-slate-400">
          <RefreshCw className="w-5 h-5 animate-spin text-violet-400" />
          <p className="text-xs">Memuat transkrip kata demi kata...</p>
        </div>
      ) : (
        <div
          className="flex flex-wrap gap-1 max-h-64 overflow-y-auto rounded-xl bg-black/30 border border-white/10 p-3"
          aria-busy={loading}
        >
          {words.map((w, idx) => {
            const isDeleted = deleted.has(keyOf(w));
            return (
              <button
                key={keyOf(w)}
                type="button"
                aria-pressed={isDeleted}
                title={`${w.start.toFixed(2)}s – ${w.end.toFixed(2)}s${w.filler ? ' · filler' : ''}`}
                onClick={(e) => toggle(idx, e.shiftKey)}
                className={`px-1.5 py-0.5 rounded-md text-xs transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 ${
                  isDeleted
                    ? 'bg-rose-500/20 text-rose-300 line-through decoration-rose-400/70'
                    : w.filler
                    ? 'bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                    : 'text-slate-200 hover:bg-white/10'
                }`}
              >
                {w.word}
              </button>
            );
          })}
        </div>
      )}

      <p className="text-[11px] font-mono text-slate-400">
        {ranges.length === 0
          ? 'Belum ada bagian yang dihapus.'
          : `${deleted.size} kata dihapus · video lebih pendek ≈ ${removedSeconds.toFixed(1)} dtk`}
      </p>
      {ranges.length > 0 && (
        <p className="text-[11px] text-slate-500">
          Subtitle dibangun ulang otomatis dari transkrip, jadi perubahan teks di tab Subtitle diabaikan selama ada potongan.
        </p>
      )}
    </div>
  );
};
