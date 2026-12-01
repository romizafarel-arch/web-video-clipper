import { useEffect, useRef, useState, type FC } from 'react';
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import type { Campaign, CampaignPlatform, ProfitTier, SocialAccount } from '../../types';
import { formatIdr } from '../../lib/api';

export interface ScorePreview {
  score: number;
  tier: ProfitTier;
  reasons: string[];
}

export type BoardFilter =
  | 'all'
  | 'niche_match'
  | 'ready'
  | 'needs_brief'
  | 'green'
  | 'active'
  | 'working'
  | 'completed'
  | 'archived';

export function extractNichesFromAccounts(accounts: SocialAccount[]): string[] {
  const seen = new Set<string>();
  const niches: string[] = [];
  for (const acc of accounts) {
    const raw = (acc.niche || '').trim();
    if (!raw) continue;
    for (const part of raw.split(/[,;/|]+/)) {
      const clean = part.replace(/^#+/, '').trim().toLowerCase();
      if (clean.length >= 2 && !seen.has(clean)) {
        seen.add(clean);
        niches.push(clean);
      }
    }
  }
  return niches;
}

export function matchCampaignNiches(campaign: Campaign, niches: string[]): string[] {
  if (niches.length === 0) return [];
  const haystack = [
    campaign.title,
    campaign.creator_name,
    campaign.raw_brief,
    campaign.sound_note,
    campaign.personal_notes,
    ...(campaign.required_hashtags || []),
  ]
    .join(' ')
    .toLowerCase();
  return niches.filter((niche) => haystack.includes(niche));
}

export type SortOption = 'score' | 'cpm' | 'competitors' | 'deadline';

export interface CampaignFormState {
  editingId: string | null;
  platform: CampaignPlatform;
  title: string;
  creator_name: string;
  source_url: string;
  campaign_url: string;
  discord_url: string;
  personal_notes: string;
  cpm_idr: string;
  total_budget_idr: string;
  remaining_budget_pct: string;
  budget_pct_known: boolean;
  per_clip_cap_idr: string;
  competitor_count: string;
  deadline_at: string;
  min_duration_sec: string;
  max_duration_sec: string;
  hashtags_text: string;
  forbidden_rules: string;
  sound_note: string;
}

export const INITIAL_FORM: CampaignFormState = {
  editingId: null,
  platform: 'motion_klip',
  title: '',
  creator_name: '',
  source_url: '',
  campaign_url: '',
  discord_url: '',
  personal_notes: '',
  cpm_idr: '',
  total_budget_idr: '',
  remaining_budget_pct: '100',
  budget_pct_known: true,
  per_clip_cap_idr: '0',
  competitor_count: '0',
  deadline_at: '',
  min_duration_sec: '0',
  max_duration_sec: '0',
  hashtags_text: '',
  forbidden_rules: '',
  sound_note: '',
};

export function computeClientProfitScore(draft: {
  cpm_idr: number;
  remaining_budget_pct: number;
  budget_pct_known?: boolean;
  per_clip_cap_idr: number;
  competitor_count: number;
  deadline_at: string;
}): ScorePreview {
  const cpm = Math.max(0, Math.round(Number(draft.cpm_idr) || 0));
  const budgetKnown = draft.budget_pct_known !== false;
  const pct = budgetKnown ? Math.min(100, Math.max(0, Number(draft.remaining_budget_pct) || 0)) : 100;
  const cap = Math.max(0, Math.round(Number(draft.per_clip_cap_idr) || 0));
  const comp = Math.max(0, Math.round(Number(draft.competitor_count) || 0));

  let hoursLeft: number | null = null;
  if (draft.deadline_at.trim()) {
    const parsedMs = Date.parse(draft.deadline_at.trim());
    if (!Number.isNaN(parsedMs)) {
      hoursLeft = (parsedMs - Date.now()) / 3_600_000;
    }
  }

  const reasons: string[] = [];

  let cpmPts = 0;
  if (cpm <= 0) {
    reasons.push('CPM Rp0 atau belum dicantumkan (+0 poin).');
  } else if (cpm <= 1000) {
    cpmPts = (cpm / 1000) * 10;
    reasons.push(`CPM rendah ${formatIdr(cpm)}/1k views (+${Math.round(cpmPts)} poin).`);
  } else if (cpm <= 2500) {
    cpmPts = 10 + ((cpm - 1000) / 1500) * 12;
    reasons.push(`CPM menengah ${formatIdr(cpm)}/1k views (+${Math.round(cpmPts)} poin).`);
  } else if (cpm < 5000) {
    cpmPts = 22 + ((cpm - 2500) / 2500) * 13;
    reasons.push(`CPM bagus ${formatIdr(cpm)}/1k views (+${Math.round(cpmPts)} poin).`);
  } else {
    cpmPts = 35;
    reasons.push(`CPM tinggi ${formatIdr(cpm)}/1k views (+35 poin).`);
  }

  let budgetPts = 0;
  if (!budgetKnown) {
    budgetPts = 12;
    reasons.push('Sisa budget tidak tercantum (+12 poin netral).');
  } else if (pct >= 70) {
    budgetPts = 30;
    reasons.push(`Sisa budget segar ${pct}% (+30 poin).`);
  } else if (pct >= 40) {
    budgetPts = 20;
    reasons.push(`Sisa budget moderat ${pct}% (+20 poin).`);
  } else if (pct > 15) {
    budgetPts = 8;
    reasons.push(`Sisa budget mulai tipis ${pct}% (+8 poin).`);
  }

  let compPts = 12;
  if (comp <= 0) {
    reasons.push('Jumlah clipper pesaing belum diketahui (+12 poin netral).');
  } else if (comp <= 30) {
    compPts = 20;
    reasons.push(`Saingan masih sepi: ${comp} clipper (+20 poin).`);
  } else if (comp <= 100) {
    compPts = 13;
    reasons.push(`Saingan moderat: ${comp} clipper (+13 poin).`);
  } else if (comp <= 300) {
    compPts = 7;
    reasons.push(`Saingan ramai: ${comp} clipper (+7 poin).`);
  } else {
    compPts = 3;
    reasons.push(`Saingan sangat padat: ${comp} clipper (+3 poin).`);
  }

  let capPts = 9;
  if (cap === 0) {
    reasons.push('Tanpa batas cap bayaran per klip (+9 poin).');
  } else if (cap >= 300_000) {
    reasons.push(`Cap per klip aman ${formatIdr(cap)} (+9 poin).`);
  } else if (cap >= 100_000) {
    capPts = 5;
    reasons.push(`Cap per klip menengah ${formatIdr(cap)} (+5 poin).`);
  } else {
    capPts = -4;
    reasons.push(`Cap per klip terlalu kecil ${formatIdr(cap)} (-4 poin).`);
  }

  let windowPts = 6;
  if (hoursLeft !== null) {
    if (hoursLeft >= 48) {
      reasons.push(`Durasi pengerjaan longgar: ${Math.floor(hoursLeft)} jam tersisa (+6 poin).`);
    } else if (hoursLeft >= 24) {
      windowPts = 4;
      reasons.push(`Waktu pengerjaan cukup: ${Math.floor(hoursLeft)} jam tersisa (+4 poin).`);
    } else if (hoursLeft >= 6) {
      windowPts = 2;
      reasons.push(`Waktu mulai mepet: ${Math.floor(hoursLeft)} jam tersisa (+2 poin).`);
    } else {
      windowPts = 0;
    }
  }

  let score = Math.max(0, Math.min(100, Math.round(cpmPts + budgetPts + compPts + capPts + windowPts)));
  let killTriggered = false;

  if (cpm <= 0) {
    score = Math.min(score, 35);
  }
  if (budgetKnown && pct <= 15) {
    score = Math.min(score, 25);
    killTriggered = true;
    reasons.unshift(`Sisa budget kritis (${pct}% <= 15%), rawan ludes sebelum klip FYP.`);
  }
  if (hoursLeft !== null && hoursLeft < 6) {
    score = Math.min(score, 20);
    killTriggered = true;
    reasons.unshift(
      hoursLeft <= 0
        ? 'Deadline campaign sudah berakhir.'
        : `Deadline terlalu mepet (${hoursLeft.toFixed(1)} jam < 6 jam).`
    );
  }

  const tier: ProfitTier = killTriggered || score < 45 ? 'red' : score >= 70 ? 'green' : 'yellow';
  return { score, tier, reasons };
}

export function computeEarningsPreview(cpmIdr: number, capIdr: number): {
  capViewsLabel: string | null;
  tiers: Array<{ viewsLabel: string; payoutIdr: number; capped: boolean }>;
} {
  if (cpmIdr <= 0) {
    return { capViewsLabel: null, tiers: [] };
  }
  const capViews = capIdr > 0 ? Math.round((capIdr / cpmIdr) * 1000) : null;
  const capViewsLabel =
    capViews !== null
      ? capViews >= 1000
        ? `${(capViews / 1000).toFixed(capViews % 1000 === 0 ? 0 : 1)}K views`
        : `${capViews} views`
      : null;

  const benchmarks = [
    { label: '10K', views: 10_000 },
    { label: '50K', views: 50_000 },
    { label: '100K', views: 100_000 },
  ];
  const tiers = benchmarks.map(({ label, views }) => {
    const raw = Math.round((views / 1000) * cpmIdr);
    const capped = capIdr > 0 && raw > capIdr;
    return {
      viewsLabel: label,
      payoutIdr: capped ? capIdr : raw,
      capped,
    };
  });
  return { capViewsLabel, tiers };
}

export function isCampaignReady(c: Pick<Campaign, 'source_url' | 'brief_readiness'>): boolean {
  if (c.brief_readiness) return c.brief_readiness === 'ready';
  return Boolean((c.source_url || '').trim());
}

export function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function parseHashtagInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.replace(/,/g, ' ').split(/\s+/)) {
    const cleaned = part.replace(/[^\w#]/g, '').replace(/^#+/, '');
    if (!cleaned) continue;
    const tag = `#${cleaned}`;
    const key = tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(tag);
    }
  }
  return out;
}

export function tierMeta(tier: ProfitTier) {
  if (tier === 'green') {
    return {
      label: 'HIJAU · GAS',
      badgeClass: 'bg-emerald-950 text-emerald-200 border-emerald-500/50',
      barClass: 'bg-emerald-400',
      ringClass: 'stroke-emerald-400',
      Icon: CheckCircle2,
    };
  }
  if (tier === 'yellow') {
    return {
      label: 'KUNING · CEK',
      badgeClass: 'bg-amber-950 text-amber-200 border-amber-500/50',
      barClass: 'bg-amber-400',
      ringClass: 'stroke-amber-400',
      Icon: AlertTriangle,
    };
  }
  return {
    label: 'MERAH · SKIP',
    badgeClass: 'bg-rose-950 text-rose-200 border-rose-500/50',
    barClass: 'bg-rose-400',
    ringClass: 'stroke-rose-400',
    Icon: XCircle,
  };
}

export interface DeadlineInfo {
  label: string;
  urgent: boolean;
  hours: number;
}

export function getDeadlineInfo(iso: string | null | undefined, nowMs: number): DeadlineInfo | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const hours = (ms - nowMs) / 3_600_000;
  if (hours <= 0) return { label: 'Berakhir', urgent: true, hours };
  const days = Math.floor(hours / 24);
  if (days >= 1) return { label: `${days} hari lagi`, urgent: false, hours };
  if (hours >= 1) return { label: `${Math.round(hours)} jam lagi`, urgent: hours < 12, hours };
  return { label: `${Math.max(1, Math.round(hours * 60))} mnt lagi`, urgent: true, hours };
}

const PLATFORM_AVATAR_CLASSES = [
  'bg-violet-500/20 text-violet-200 border-violet-500/40',
  'bg-cyan-500/20 text-cyan-200 border-cyan-500/40',
  'bg-emerald-500/20 text-emerald-200 border-emerald-500/40',
  'bg-amber-500/20 text-amber-200 border-amber-500/40',
];

export function platformAvatar(label: string): { initials: string; className: string } {
  const words = label.trim().split(/\s+/).filter(Boolean);
  const initials = (words.length > 1 ? words.map((w) => w[0]).join('') : label).slice(0, 2).toUpperCase();
  const hash = Array.from(label).reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return { initials: initials || 'CP', className: PLATFORM_AVATAR_CLASSES[hash % PLATFORM_AVATAR_CLASSES.length] };
}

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
