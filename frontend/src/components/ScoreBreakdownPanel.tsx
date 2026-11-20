import { useState, type FC } from 'react';
import { ChevronDown, Flame, MessageSquare, Mic, Brain } from 'lucide-react';
import type { ScoreBreakdown } from '../types';

interface ScoreBreakdownPanelProps {
  breakdown?: ScoreBreakdown | null;
  /** Start expanded (used in the roomier Studio panel). */
  defaultOpen?: boolean;
}

interface Part {
  key: string;
  label: string;
  points: number;
  detail: string;
  bar: string;
  icon: FC<{ className?: string }>;
}

const buildParts = (b: ScoreBreakdown): Part[] => {
  const ev = b.evidence;
  return [
    {
      key: 'base',
      label: 'Penilaian AI',
      points: b.base,
      detail: 'Skor dasar dari analisis transkrip',
      bar: 'bg-violet-500',
      icon: Brain,
    },
    {
      key: 'replay',
      label: 'Sering diputar ulang',
      points: b.replay,
      detail:
        typeof ev.replay_avg === 'number'
          ? `Intensitas replay rata-rata ${Math.round(ev.replay_avg * 100)}%, puncak ${Math.round(
              (ev.replay_peak ?? ev.replay_avg) * 100
            )}%`
          : 'Data replay YouTube tidak tersedia',
      bar: 'bg-amber-500',
      icon: Flame,
    },
    {
      key: 'comments',
      label: 'Disebut di komentar',
      points: b.comments,
      detail:
        ev.comment_mentions > 0
          ? `${ev.comment_mentions} komentar menyebut timestamp di klip ini`
          : 'Tidak ada komentar bertimestamp di sini',
      bar: 'bg-sky-500',
      icon: MessageSquare,
    },
    {
      key: 'audio',
      label: 'Lonjakan audio',
      points: b.audio,
      detail:
        typeof ev.audio_peak_db === 'number'
          ? `Puncak ${ev.audio_peak_db} dB, ${ev.audio_spikes ?? 0} lonjakan`
          : 'Audio tidak dianalisis',
      bar: 'bg-emerald-500',
      icon: Mic,
    },
  ];
};

const ReplaySparkline: FC<{ profile: number[] }> = ({ profile }) => {
  if (profile.length === 0) return null;
  return (
    <div
      role="img"
      aria-label="Grafik intensitas replay sepanjang klip"
      className="flex items-end gap-px h-8 rounded bg-zinc-950/70 border border-zinc-800 px-1 py-1"
    >
      {profile.map((v, i) => (
        <div
          key={i}
          className="flex-1 rounded-sm bg-amber-500/80"
          style={{ height: `${Math.max(6, Math.round(v * 100))}%` }}
        />
      ))}
    </div>
  );
};

const ScoreBreakdownPanel: FC<ScoreBreakdownPanelProps> = ({ breakdown, defaultOpen = false }) => {
  const [open, setOpen] = useState(defaultOpen);
  if (!breakdown) return null;

  const parts = buildParts(breakdown);
  const hasEvidence = breakdown.replay > 0 || breakdown.comments > 0 || breakdown.audio > 0;
  const { evidence } = breakdown;

  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/50">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 text-[11px] font-semibold text-zinc-300 hover:text-zinc-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 rounded-lg"
      >
        <span>Kenapa klip ini dipilih?</span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-zinc-500 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="px-2.5 pb-2.5 space-y-2.5">
          {breakdown.reason && <p className="text-[11px] leading-relaxed text-zinc-400">{breakdown.reason}</p>}

          <ul className="space-y-1.5">
            {parts.map(({ key, label, points, detail, bar, icon: Icon }) => (
              <li key={key} className="space-y-0.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="flex items-center gap-1.5 text-zinc-300">
                    <Icon className="w-3 h-3 text-zinc-500" />
                    {label}
                  </span>
                  <span className="font-mono text-zinc-200">
                    {key === 'base' ? points : `+${points}`}
                  </span>
                </div>
                <div className="h-1 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${bar}`}
                    style={{ width: `${Math.min(100, Math.round((points / (key === 'base' ? 100 : 15)) * 100))}%` }}
                  />
                </div>
                <p className="text-[10px] text-zinc-500">{detail}</p>
              </li>
            ))}
          </ul>

          {breakdown.replay_profile.length > 0 && <ReplaySparkline profile={breakdown.replay_profile} />}

          {evidence.top_comment && (
            <blockquote className="border-l-2 border-sky-500/50 pl-2 text-[11px] text-zinc-400 italic">
              {evidence.top_comment}
              {typeof evidence.top_comment_likes === 'number' && evidence.top_comment_likes > 0 && (
                <span className="not-italic text-zinc-600"> · {evidence.top_comment_likes} suka</span>
              )}
            </blockquote>
          )}

          <p className="text-[10px] text-zinc-500 font-mono">
            Total {breakdown.final}/100
            {breakdown.capped ? ' (dibatasi maks. 100)' : ''}
            {!hasEvidence ? ' · murni penilaian AI, tanpa data penonton' : ''}
          </p>
        </div>
      )}
    </div>
  );
};

export default ScoreBreakdownPanel;
