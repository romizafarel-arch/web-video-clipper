import type { FC } from 'react';
import type { CutRange } from '../types';
import { formatTimeDisplay } from '../lib/vtt';

interface ClipTimelineProps {
  /** Visible window in source seconds. */
  min: number;
  max: number;
  start: number;
  end: number;
  origStart: number;
  origEnd: number;
  /** Playhead in source seconds. */
  playhead: number;
  cuts: CutRange[];
  onChange: (start: number, end: number) => void;
}

const MIN_CLIP_SECONDS = 0.5;
const THUMB_PX = 14;

export const ClipTimeline: FC<ClipTimelineProps> = ({
  min,
  max,
  start,
  end,
  origStart,
  origEnd,
  playhead,
  cuts,
  onChange,
}) => {
  const span = Math.max(1, max - min);
  const pct = (v: number) => Math.min(100, Math.max(0, ((v - min) / span) * 100));
  const round = (v: number) => Number(v.toFixed(1));

  return (
    <div className="space-y-2">
      <div className="relative h-16 rounded-xl border border-white/10 bg-[#0a0a0f]">
        {/* Visuals sit inside the thumb travel so percentages line up with the native thumbs. */}
        <div className="absolute inset-y-0" style={{ left: THUMB_PX / 2, right: THUMB_PX / 2 }} aria-hidden="true">
          <div
            className="absolute inset-y-1 rounded-lg border border-dashed border-white/20 bg-white/[0.05]"
            style={{ left: `${pct(origStart)}%`, width: `${pct(origEnd) - pct(origStart)}%` }}
          />
          <div
            className="absolute inset-y-0 rounded-lg border-2 border-violet-400 bg-violet-500/25"
            style={{ left: `${pct(start)}%`, width: `${Math.max(0, pct(end) - pct(start))}%` }}
          />
          {cuts.map((c) => (
            <div
              key={`${c.start}-${c.end}`}
              className="absolute inset-y-2 rounded-md border border-dashed border-rose-400/70 bg-rose-400/30"
              style={{ left: `${pct(c.start)}%`, width: `${Math.max(0.5, pct(c.end) - pct(c.start))}%` }}
            />
          ))}
          <div
            className="absolute -inset-y-1 w-0.5 bg-white shadow-[0_0_8px_rgba(248,250,252,0.7)]"
            style={{ left: `${pct(playhead)}%` }}
          />
        </div>

        <input
          type="range"
          className="dual-range z-10"
          min={min}
          max={max}
          step={0.1}
          value={Math.min(Math.max(start, min), max)}
          onChange={(e) => onChange(round(Math.min(parseFloat(e.target.value), end - MIN_CLIP_SECONDS)), end)}
          aria-label="Titik mulai klip"
        />
        <input
          type="range"
          className="dual-range z-20"
          min={min}
          max={max}
          step={0.1}
          value={Math.min(Math.max(end, min), max)}
          onChange={(e) => onChange(start, round(Math.max(parseFloat(e.target.value), start + MIN_CLIP_SECONDS)))}
          aria-label="Titik selesai klip"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 font-mono text-[11px] text-slate-400">
        <span>{formatTimeDisplay(min)}</span>
        <span className="text-cyan-300">
          {formatTimeDisplay(start)} → {formatTimeDisplay(end)} · {Math.max(0, end - start).toFixed(1)}s
        </span>
        <span>{formatTimeDisplay(max)}</span>
      </div>

      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm border border-dashed border-white/30 bg-white/10" />
          Rentang asli
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-violet-500" />
          Rentang baru
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm bg-rose-400/60" />
          Dihapus lewat transkrip
        </span>
      </div>
    </div>
  );
};
