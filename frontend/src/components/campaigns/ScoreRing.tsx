import { useEffect, useRef, useState, type FC } from 'react';
import type { ProfitTier } from '../../types';
import { tierMeta } from './campaignUtils';

function useCountUp(target: number, durationMs = 600): number {
  const [value, setValue] = useState(0);
  const valueRef = useRef(0);
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = reduced ? 0 : durationMs;
    const from = valueRef.current;
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = duration > 0 ? Math.min(1, (now - start) / duration) : 1;
      const next = Math.round(from + (target - from) * (1 - (1 - t) ** 3));
      valueRef.current = next;
      setValue(next);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, durationMs]);
  return value;
}

export const ScoreRing: FC<{ score: number; tier: ProfitTier; size?: 'md' | 'lg' }> = ({
  score,
  tier,
  size = 'md',
}) => {
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const clamped = useCountUp(Math.min(100, Math.max(0, Math.round(score))));
  const offset = circumference - (clamped / 100) * circumference;
  const meta = tierMeta(tier);
  const dim = size === 'lg' ? 'w-16 h-16 sm:w-20 sm:h-20' : 'w-14 h-14 sm:w-16 sm:h-16';
  const textSize = size === 'lg' ? 'text-xl sm:text-2xl' : 'text-lg sm:text-xl';

  return (
    <div
      className={`relative shrink-0 inline-flex items-center justify-center ${dim}`}
      aria-label={`Skor cuan ${Math.round(score)} dari 100`}
    >
      <svg viewBox="0 0 64 64" className="w-full h-full -rotate-90" aria-hidden="true">
        <circle cx="32" cy="32" r={radius} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="5" />
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          strokeWidth="5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className={`${meta.ringClass} transition-[stroke-dashoffset] duration-700 motion-reduce:transition-none`}
        />
      </svg>
      <span className={`absolute font-mono font-bold tabular-nums text-zinc-100 ${textSize}`}>{clamped}</span>
    </div>
  );
};
