import { useState, useEffect, useMemo, useCallback, useRef, type FC, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ClipboardPaste,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Globe,
  ImagePlus,
  Info,
  Layers,
  Link2,
  LogIn,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Timer,
  Trash2,
  TrendingUp,
  Trophy,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  AppConfig,
  Campaign,
  CampaignInput,
  CampaignPlatform,
  CampaignStatus,
  CampaignSyncResult,
  CampaignSyncStatusResponse,
  ProfitTier,
  SyncPlatformId,
} from '../types';
import {
  CAMPAIGN_PLATFORM_OPTIONS,
  createCampaign,
  deleteCampaign,
  fetchCampaigns,
  fetchCampaignSyncStatus,
  formatIdr,
  formatPlatformLabel,
  openCampaignSyncLoginBrowser,
  parseCampaignBrief,
  runCampaignSync,
  updateCampaign,
} from '../lib/api';
import { Button } from './ui/button';
import { Input } from './ui/input';

interface ScorePreview {
  score: number;
  tier: ProfitTier;
  reasons: string[];
}

function computeClientProfitScore(draft: {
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

function toDatetimeLocalValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function parseHashtagInput(raw: string): string[] {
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

type BoardFilter = 'all' | 'green' | 'active' | 'working' | 'completed';

interface CampaignFormState {
  editingId: string | null;
  platform: CampaignPlatform;
  title: string;
  creator_name: string;
  source_url: string;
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

const INITIAL_FORM: CampaignFormState = {
  editingId: null,
  platform: 'motion_klip',
  title: '',
  creator_name: '',
  source_url: '',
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

function tierMeta(tier: ProfitTier) {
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

function useCountUp(target: number, durationMs = 700): number {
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

const FormSection: FC<{ title: string; hint: string; defaultOpen?: boolean; children: ReactNode }> = ({
  title,
  hint,
  defaultOpen = false,
  children,
}) => (
  <details open={defaultOpen} className="group rounded-xl border border-white/[0.08] bg-zinc-950/40">
    <summary className="list-none flex min-h-[48px] items-center justify-between gap-2 rounded-xl px-3.5 cursor-pointer hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 [&::-webkit-details-marker]:hidden">
      <span className="min-w-0">
        <span className="text-sm font-bold text-zinc-100">{title}</span>
        <span className="ml-2 text-xs text-zinc-400">{hint}</span>
      </span>
      <ChevronDown
        className="w-4 h-4 shrink-0 text-zinc-400 transition-transform group-open:rotate-180 motion-reduce:transition-none"
        aria-hidden="true"
      />
    </summary>
    <div className="space-y-4 px-3.5 pb-4 pt-1">{children}</div>
  </details>
);

const ScoreRing: FC<{ score: number; tier: ProfitTier; size?: 'md' | 'lg' }> = ({
  score,
  tier,
  size = 'md',
}) => {
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const clamped = useCountUp(Math.min(100, Math.max(0, Math.round(score))));
  return (
    <div
      role="img"
      aria-label={`Skor cuan ${clamped} dari 100`}
      className={`relative shrink-0 ${size === 'lg' ? 'w-24 h-24' : 'w-16 h-16'}`}
    >
      <svg viewBox="0 0 64 64" className="w-full h-full -rotate-90" aria-hidden="true">
        <circle cx="32" cy="32" r={radius} fill="none" strokeWidth="6" className="stroke-zinc-800" />
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped / 100)}
          className={tierMeta(tier).ringClass}
        />
      </svg>
      <span
        aria-hidden="true"
        className={`absolute inset-0 flex items-center justify-center font-mono font-extrabold text-zinc-100 ${
          size === 'lg' ? 'text-2xl' : 'text-lg'
        }`}
      >
        {clamped}
      </span>
    </div>
  );
};

interface DeadlineInfo {
  ms: number;
  label: string;
  urgent: boolean;
  expired: boolean;
}

function getDeadlineInfo(iso: string | null | undefined, nowMs: number): DeadlineInfo | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const hours = (ms - nowMs) / 3_600_000;
  if (hours <= 0) return { ms, label: 'Deadline lewat', urgent: true, expired: true };
  const days = Math.floor(hours / 24);
  const label =
    days > 0
      ? `${days} hari ${Math.floor(hours % 24)} jam lagi`
      : hours >= 1
      ? `${Math.floor(hours)} jam lagi`
      : `${Math.max(1, Math.round(hours * 60))} menit lagi`;
  return { ms, label, urgent: hours < 6, expired: false };
}

const PLATFORM_AVATAR_CLASSES = [
  'border-violet-400/40 bg-violet-500/20 text-violet-200',
  'border-cyan-400/40 bg-cyan-500/15 text-cyan-200',
  'border-pink-400/40 bg-pink-500/15 text-pink-200',
] as const;

function platformAvatar(label: string): { initials: string; className: string } {
  const words = label.trim().split(/\s+/).filter(Boolean);
  const initials = (words.length > 1 ? words.map((w) => w[0]).join('') : label).slice(0, 2).toUpperCase();
  let hash = 0;
  for (const ch of label) hash += ch.charCodeAt(0);
  return { initials, className: PLATFORM_AVATAR_CLASSES[hash % PLATFORM_AVATAR_CLASSES.length] };
}

interface CampaignHubViewProps {
  config: AppConfig | null;
  activeCampaignId?: string | null;
  onSelectCampaign: (campaign: Campaign) => void;
  onOpenSettings: () => void;
}

export const CampaignHubView: FC<CampaignHubViewProps> = ({
  config,
  activeCampaignId,
  onSelectCampaign,
  onOpenSettings,
}) => {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [isLoadingList, setIsLoadingList] = useState<boolean>(true);
  const [listError, setListError] = useState<string | null>(null);

  const [rawBrief, setRawBrief] = useState<string>('');
  const [screenshotDataUrl, setScreenshotDataUrl] = useState<string | null>(null);
  const [screenshotName, setScreenshotName] = useState<string>('');
  const [isParsing, setIsParsing] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [busyCardId, setBusyCardId] = useState<string | null>(null);

  const [form, setForm] = useState<CampaignFormState>(INITIAL_FORM);
  const [isFormOpen, setIsFormOpen] = useState<boolean>(false);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [boardFilter, setBoardFilter] = useState<BoardFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [syncPlatform, setSyncPlatform] = useState<SyncPlatformId>('motion_klip');
  const [syncUrlOverride, setSyncUrlOverride] = useState<string>('');
  const [showSyncUrlInput, setShowSyncUrlInput] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<CampaignSyncStatusResponse | null>(null);
  const [isLoadingSyncStatus, setIsLoadingSyncStatus] = useState<boolean>(true);
  const [syncStatusError, setSyncStatusError] = useState<string | null>(null);
  const [isOpeningLogin, setIsOpeningLogin] = useState<boolean>(false);
  const [isWaitingLoginClose, setIsWaitingLoginClose] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastSyncResult, setLastSyncResult] = useState<CampaignSyncResult | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const formPanelRef = useRef<HTMLDivElement | null>(null);
  const isSyncingRef = useRef<boolean>(false);
  const syncTargetRef = useRef<{ platform: SyncPlatformId; url: string }>({
    platform: 'motion_klip',
    url: '',
  });
  syncTargetRef.current = {
    platform: syncPlatform,
    url: syncUrlOverride.trim(),
  };

  const loadSyncStatus = useCallback(async () => {
    setIsLoadingSyncStatus(true);
    setSyncStatusError(null);
    try {
      const status = await fetchCampaignSyncStatus();
      setSyncStatus(status);
      return status;
    } catch (err) {
      setSyncStatusError(err instanceof Error ? err.message : 'Gagal memeriksa status sync.');
      return null;
    } finally {
      setIsLoadingSyncStatus(false);
    }
  }, []);

  const loadCampaigns = useCallback(async () => {
    setIsLoadingList(true);
    setListError(null);
    try {
      const res = await fetchCampaigns();
      setCampaigns(res.campaigns);
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Gagal memuat daftar campaign.');
    } finally {
      setIsLoadingList(false);
    }
  }, []);

  const runSyncForPlatform = useCallback(
    async (platform: SyncPlatformId, url?: string) => {
      if (isSyncingRef.current) return;
      isSyncingRef.current = true;
      setIsSyncing(true);
      try {
        const res = await runCampaignSync({
          platform,
          url: url || undefined,
          max_items: 100,
        });
        setLastSyncResult(res);
        if (res.status === 'ok') {
          toast.success(res.message);
          await loadCampaigns();
        } else if (res.status === 'login_required' || res.status === 'blocked_challenge') {
          toast.warning(res.message);
        } else {
          toast.error(res.message);
        }
        await loadSyncStatus();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal menjalankan sync campaign.';
        toast.error(msg);
        setLastSyncResult({
          status: 'error',
          platform,
          platform_label: formatPlatformLabel(platform),
          target_url: url || '',
          final_url: url || '',
          extraction_mode: 'none',
          synced_count: 0,
          created_count: 0,
          updated_count: 0,
          campaigns: [],
          message: msg,
        });
      } finally {
        isSyncingRef.current = false;
        setIsSyncing(false);
      }
    },
    [loadCampaigns, loadSyncStatus]
  );

  useEffect(() => {
    let active = true;
    fetchCampaigns()
      .then((res) => {
        if (active) {
          setCampaigns(res.campaigns);
          setListError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setListError(err instanceof Error ? err.message : 'Gagal memuat daftar campaign.');
        }
      })
      .finally(() => {
        if (active) {
          setIsLoadingList(false);
        }
      });

    fetchCampaignSyncStatus()
      .then((status) => {
        if (!active) return;
        setSyncStatus(status);
        setSyncStatusError(null);
        if (status.login_browser_open) {
          setIsWaitingLoginClose(true);
        }
      })
      .catch((err) => {
        if (active) {
          setSyncStatusError(err instanceof Error ? err.message : 'Gagal memeriksa status sync.');
        }
      })
      .finally(() => {
        if (active) {
          setIsLoadingSyncStatus(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isWaitingLoginClose) return;

    const timer = window.setInterval(() => {
      void fetchCampaignSyncStatus()
        .then((nextStatus) => {
          setSyncStatus(nextStatus);
          setSyncStatusError(null);

          if (nextStatus.login_browser_open) {
            return;
          }

          setIsWaitingLoginClose(false);
          if (nextStatus.last_login_error) {
            toast.error(`Login browser error: ${nextStatus.last_login_error}`);
          } else if (nextStatus.playwright_installed && nextStatus.profile_exists) {
            const target = syncTargetRef.current;
            void runSyncForPlatform(target.platform, target.url || undefined);
          }
        })
        .catch(() => {
          // Ignore transient polling error while login browser is open.
        });
    }, 1500);

    return () => {
      window.clearInterval(timer);
    };
  }, [isWaitingLoginClose, runSyncForPlatform]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isFormOpen) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    formPanelRef.current?.focus();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFormOpen(false);
        return;
      }
      const panel = formPanelRef.current;
      if (e.key !== 'Tab' || !panel) return;
      const focusables = panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]):not([type="file"]), select:not([disabled]), textarea:not([disabled]), summary'
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      opener?.focus();
    };
  }, [isFormOpen]);

  const livePreview = useMemo<ScorePreview>(
    () =>
      computeClientProfitScore({
        cpm_idr: Number(form.cpm_idr) || 0,
        remaining_budget_pct: form.remaining_budget_pct === '' ? 100 : Number(form.remaining_budget_pct),
        budget_pct_known: form.remaining_budget_pct.trim() !== '' && form.budget_pct_known,
        per_clip_cap_idr: Number(form.per_clip_cap_idr) || 0,
        competitor_count: Number(form.competitor_count) || 0,
        deadline_at: form.deadline_at,
      }),
    [
      form.cpm_idr,
      form.remaining_budget_pct,
      form.budget_pct_known,
      form.per_clip_cap_idr,
      form.competitor_count,
      form.deadline_at,
    ]
  );

  const readImageFileToDataUrl = (file: File) => {
    if (!file.type.startsWith('image/')) {
      toast.error('File yang ditempel harus berupa gambar screenshot (PNG/JPG/WebP).');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error('Ukuran screenshot maksimal 8 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setScreenshotDataUrl(reader.result);
        setScreenshotName(file.name || 'screenshot-brief.png');
        toast.success('Screenshot brief siap diekstrak.');
      }
    };
    reader.onerror = () => {
      toast.error('Gagal membaca file gambar screenshot.');
    };
    reader.readAsDataURL(file);
  };

  const handlePasteBriefArea = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          readImageFileToDataUrl(file);
          return;
        }
      }
    }
  };

  const handleExtractWithAi = async () => {
    if (!rawBrief.trim() && !screenshotDataUrl) {
      toast.error('Tempel teks brief atau screenshot campaign terlebih dahulu.');
      return;
    }
    const hasAnyKey = Boolean(config?.has_gemini_key || config?.has_openai_key);
    if (!hasAnyKey) {
      toast.error('API key LLM belum diisi. Buka Pengaturan untuk mengisi key Gemini atau OpenAI.');
      return;
    }

    setIsParsing(true);
    try {
      const res = await parseCampaignBrief({
        raw_text: rawBrief,
        image_base64: screenshotDataUrl || undefined,
        platform_hint: form.platform,
        save: false,
      });
      const c = res.campaign;
      setForm((prev) => ({
        ...prev,
        platform: c.platform || prev.platform,
        title: c.title || prev.title,
        creator_name: c.creator_name || '',
        source_url: c.source_url || '',
        cpm_idr: String(c.cpm_idr ?? 0),
        total_budget_idr: String(c.total_budget_idr ?? 0),
        remaining_budget_pct: c.budget_pct_known === false ? '' : String(c.remaining_budget_pct ?? 100),
        budget_pct_known: c.budget_pct_known !== false,
        per_clip_cap_idr: String(c.per_clip_cap_idr ?? 0),
        competitor_count: String(c.competitor_count ?? 0),
        deadline_at: toDatetimeLocalValue(c.deadline_at),
        min_duration_sec: String(c.min_duration_sec ?? 0),
        max_duration_sec: String(c.max_duration_sec ?? 0),
        hashtags_text: (c.required_hashtags || []).join(' '),
        forbidden_rules: c.forbidden_rules || '',
        sound_note: c.sound_note || '',
      }));
      toast.success('Brief berhasil diekstrak. Cek angka sebelum menyimpan.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengekstrak brief.');
    } finally {
      setIsParsing(false);
    }
  };

  const resetForm = () => {
    setForm(INITIAL_FORM);
    setRawBrief('');
    setScreenshotDataUrl(null);
    setScreenshotName('');
  };

  const handleSaveCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = form.title.trim();
    if (!cleanTitle) {
      toast.error('Judul campaign wajib diisi.');
      return;
    }

    let deadlineIso: string | null = null;
    if (form.deadline_at.trim()) {
      const parsedMs = Date.parse(form.deadline_at.trim());
      if (Number.isNaN(parsedMs)) {
        toast.error('Format deadline tidak valid.');
        return;
      }
      deadlineIso = new Date(parsedMs).toISOString();
    }

    const budgetKnown = form.remaining_budget_pct.trim() !== '' && form.budget_pct_known;

    const payload: CampaignInput = {
      platform: form.platform,
      title: cleanTitle,
      creator_name: form.creator_name.trim(),
      source_url: form.source_url.trim(),
      cpm_idr: Math.max(0, Math.round(Number(form.cpm_idr) || 0)),
      total_budget_idr: Math.max(0, Math.round(Number(form.total_budget_idr) || 0)),
      remaining_budget_pct: budgetKnown
        ? Math.min(100, Math.max(0, Number(form.remaining_budget_pct)))
        : 100,
      budget_pct_known: budgetKnown,
      per_clip_cap_idr: Math.max(0, Math.round(Number(form.per_clip_cap_idr) || 0)),
      competitor_count: Math.max(0, Math.round(Number(form.competitor_count) || 0)),
      deadline_at: deadlineIso,
      min_duration_sec: Math.max(0, Math.round(Number(form.min_duration_sec) || 0)),
      max_duration_sec: Math.max(0, Math.round(Number(form.max_duration_sec) || 0)),
      required_hashtags: parseHashtagInput(form.hashtags_text),
      forbidden_rules: form.forbidden_rules.trim(),
      sound_note: form.sound_note.trim(),
      raw_brief: rawBrief.trim(),
    };

    setIsSaving(true);
    try {
      if (form.editingId) {
        const updated = await updateCampaign(form.editingId, payload);
        setCampaigns((prev) =>
          [...prev.map((item) => (item.id === updated.id ? updated : item))].sort(
            (a, b) => b.profit_score - a.profit_score
          )
        );
        toast.success('Campaign diperbarui dan skor dihitung ulang.');
      } else {
        const created = await createCampaign(payload);
        setCampaigns((prev) =>
          [created, ...prev.filter((item) => item.id !== created.id)].sort(
            (a, b) => b.profit_score - a.profit_score
          )
        );
        toast.success('Campaign masuk papan ranking.');
      }
      resetForm();
      setIsFormOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan campaign.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleEditIntoForm = (c: Campaign) => {
    setForm({
      editingId: c.id,
      platform: c.platform,
      title: c.title,
      creator_name: c.creator_name,
      source_url: c.source_url,
      cpm_idr: String(c.cpm_idr),
      total_budget_idr: String(c.total_budget_idr),
      remaining_budget_pct: c.budget_pct_known === false ? '' : String(c.remaining_budget_pct),
      budget_pct_known: c.budget_pct_known !== false,
      per_clip_cap_idr: String(c.per_clip_cap_idr),
      competitor_count: String(c.competitor_count),
      deadline_at: toDatetimeLocalValue(c.deadline_at),
      min_duration_sec: String(c.min_duration_sec),
      max_duration_sec: String(c.max_duration_sec),
      hashtags_text: c.required_hashtags.join(' '),
      forbidden_rules: c.forbidden_rules,
      sound_note: c.sound_note,
    });
    setRawBrief(c.raw_brief || '');
    setScreenshotDataUrl(null);
    setScreenshotName('');
    setIsFormOpen(true);
  };

  const openNewForm = () => {
    if (form.editingId) resetForm();
    setIsFormOpen(true);
  };

  const handleQuickStatusChange = async (campaign: Campaign, nextStatus: CampaignStatus) => {
    setBusyCardId(campaign.id);
    try {
      const updated = await updateCampaign(campaign.id, { status: nextStatus });
      setCampaigns((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      toast.success(`Status diubah ke ${nextStatus === 'completed' ? 'Selesai' : 'Aktif'}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memperbarui status.');
    } finally {
      setBusyCardId(null);
    }
  };

  const handleDelete = async (campaign: Campaign) => {
    if (!window.confirm(`Hapus campaign "${campaign.title}" dari daftar?`)) return;
    setBusyCardId(campaign.id);
    try {
      await deleteCampaign(campaign.id);
      setCampaigns((prev) => prev.filter((item) => item.id !== campaign.id));
      if (form.editingId === campaign.id) {
        resetForm();
      }
      toast.success('Campaign dihapus.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menghapus campaign.');
    } finally {
      setBusyCardId(null);
    }
  };

  const filteredCampaigns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return [...campaigns]
      .filter((c) => {
        if (boardFilter === 'green' && c.profit_tier !== 'green') return false;
        if (boardFilter === 'active' && c.status !== 'active') return false;
        if (boardFilter === 'working' && c.status !== 'working') return false;
        if (boardFilter === 'completed' && c.status !== 'completed') return false;
        if (!q) return true;
        const haystack = [
          c.title,
          c.creator_name,
          formatPlatformLabel(c.platform),
          ...c.required_hashtags,
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(q);
      })
      .sort((a, b) => b.profit_score - a.profit_score);
  }, [campaigns, boardFilter, searchQuery]);

  const handleOpenSyncLogin = async () => {
    setIsOpeningLogin(true);
    try {
      const res = await openCampaignSyncLoginBrowser({
        platform: syncPlatform,
        url: syncUrlOverride.trim() || undefined,
      });
      if (res.status === 'browser_opened') {
        setIsWaitingLoginClose(true);
        toast.success(res.message);
      } else {
        toast.error(res.message);
      }
      await loadSyncStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal membuka jendela login browser.');
    } finally {
      setIsOpeningLogin(false);
    }
  };

  const handleRunSyncNow = async () => {
    await runSyncForPlatform(syncPlatform, syncUrlOverride.trim() || undefined);
  };

  const handleCopyInstallHint = async () => {
    const hint = syncStatus?.install_hint;
    if (!hint) return;
    try {
      await navigator.clipboard.writeText(hint);
      toast.success('Perintah install Playwright disalin.');
    } catch {
      toast.error('Gagal menyalin perintah. Salin manual dari kotak teks.');
    }
  };

  const selectedSyncPlatformInfo = useMemo(() => {
    const fallback =
      syncPlatform === 'ternakklip'
        ? { id: 'ternakklip' as const, label: 'TernakKlip', default_url: 'https://app.ternakklip.com' }
        : { id: 'motion_klip' as const, label: 'Motion Klip', default_url: 'https://www.motionklip.online/explore' };
    return syncStatus?.platforms.find((p) => p.id === syncPlatform) || fallback;
  }, [syncPlatform, syncStatus]);

  const boardStats = useMemo(() => {
    let nearest: { campaign: Campaign; info: DeadlineInfo } | null = null;
    let cpmSum = 0;
    let cpmCount = 0;
    for (const c of campaigns) {
      if (c.cpm_idr > 0) {
        cpmSum += c.cpm_idr;
        cpmCount += 1;
      }
      if (c.status === 'completed') continue;
      const info = getDeadlineInfo(c.deadline_at, nowMs);
      if (info && !info.expired && (!nearest || info.ms < nearest.info.ms)) {
        nearest = { campaign: c, info };
      }
    }
    return {
      total: campaigns.length,
      activeCount: campaigns.filter((c) => c.status === 'active').length,
      workingCount: campaigns.filter((c) => c.status === 'working').length,
      greenCount: campaigns.filter((c) => c.profit_tier === 'green').length,
      avgCpm: cpmCount > 0 ? Math.round(cpmSum / cpmCount) : 0,
      nearest,
    };
  }, [campaigns, nowMs]);

  const firstCampaign = filteredCampaigns[0];
  const topPick =
    firstCampaign && firstCampaign.profit_tier !== 'red' && firstCampaign.status !== 'completed'
      ? firstCampaign
      : null;
  const otherCampaigns = topPick ? filteredCampaigns.slice(1) : filteredCampaigns;

  const renderCampaignCard = (c: Campaign, featured: boolean, index: number) => {
    const enterStyle = { animationDelay: `${Math.min(index, 8) * 50}ms` };
    const meta = tierMeta(c.profit_tier);
    const TierIcon = meta.Icon;
    const isSelectedForWork = activeCampaignId === c.id;
    const isCardBusy = busyCardId === c.id;
    const pctClamped = Math.min(100, Math.max(0, Math.round(c.remaining_budget_pct)));
    const platformLabel = formatPlatformLabel(c.platform);
    const avatar = platformAvatar(platformLabel);
    const deadline = getDeadlineInfo(c.deadline_at, nowMs);
    const chipClass =
      'inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-1 text-zinc-300';
    const iconButtonClass =
      'min-h-[44px] min-w-[44px] h-11 w-11 p-0 inline-flex items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400';

    const body = (
      <>
        <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1 ${meta.barClass}`} />

        {featured && (
          <p className="mb-3 inline-flex items-center gap-1.5 rounded-full border border-pink-400/40 bg-pink-500/10 px-2.5 py-1 text-xs font-bold text-pink-200">
            <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
            Top Pick · Skor tertinggi
          </p>
        )}

        <div className="flex items-start gap-4">
          <ScoreRing score={c.profit_score} tier={c.profit_tier} size={featured ? 'lg' : 'md'} />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                aria-hidden="true"
                className={`inline-flex w-7 h-7 items-center justify-center rounded-lg border text-[11px] font-bold ${avatar.className}`}
              >
                {avatar.initials}
              </span>
              <span className="text-xs font-semibold text-zinc-300">{platformLabel}</span>
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold font-mono ${meta.badgeClass}`}
              >
                <TierIcon className="w-3 h-3 shrink-0" aria-hidden="true" />
                {meta.label}
              </span>
              {c.status !== 'active' && (
                <span
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                    c.status === 'working'
                      ? 'border-violet-400/50 bg-violet-500/15 text-violet-200'
                      : 'border-zinc-700 bg-zinc-900 text-zinc-300'
                  }`}
                >
                  {c.status === 'working' ? 'Sedang Digarap' : 'Selesai'}
                </span>
              )}
            </div>
            <h3
              className={`font-headline font-bold text-zinc-100 break-words ${
                featured ? 'text-lg sm:text-2xl' : 'text-base sm:text-lg'
              }`}
            >
              {c.title}
            </h3>
            {c.creator_name && <p className="truncate text-xs text-zinc-400">oleh {c.creator_name}</p>}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <div>
            <span className="block text-xs text-zinc-400">CPM / 1K</span>
            <span className="font-mono text-lg font-bold text-zinc-100">{formatIdr(c.cpm_idr)}</span>
          </div>
          <div>
            <span className="block text-xs text-zinc-400">Cap per Klip</span>
            <span className="font-mono text-lg font-bold text-zinc-100">
              {c.per_clip_cap_idr > 0 ? formatIdr(c.per_clip_cap_idr) : 'Tanpa Batas'}
            </span>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2 text-xs">
          {deadline && (
            <span
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 font-semibold ${
                deadline.urgent
                  ? 'border-rose-500/50 bg-rose-950/60 text-rose-200'
                  : 'border-zinc-700 bg-zinc-900 text-zinc-200'
              }`}
            >
              <Clock className="w-3.5 h-3.5" aria-hidden="true" />
              {deadline.label}
            </span>
          )}
          <span className={chipClass}>
            <Users className="w-3.5 h-3.5" aria-hidden="true" />
            {c.competitor_count > 0 ? `${c.competitor_count} pesaing` : 'Pesaing belum tahu'}
          </span>
          <span className={chipClass}>
            <Timer className="w-3.5 h-3.5" aria-hidden="true" />
            {c.min_duration_sec > 0 || c.max_duration_sec > 0
              ? `${c.min_duration_sec || 0}-${c.max_duration_sec || 'bebas'} dtk`
              : 'Durasi bebas'}
          </span>
        </div>

        <div className="mt-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-zinc-300">Sisa Budget</span>
            <span className="font-mono font-bold text-zinc-100">
              {pctClamped}%
              {c.total_budget_idr > 0 ? ` dari ${formatIdr(c.total_budget_idr)}` : ''}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={`Sisa budget ${c.title}`}
            aria-valuenow={pctClamped}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden"
          >
            <div className={`h-full transition-all ${meta.barClass}`} style={{ width: `${pctClamped}%` }} />
          </div>
        </div>

        {(c.required_hashtags.length > 0 || c.sound_note || c.forbidden_rules) && (
          <div className="mt-3 space-y-1.5 text-xs text-zinc-300">
            {c.required_hashtags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {c.required_hashtags.map((tag) => (
                  <span
                    key={tag}
                    className="font-mono rounded bg-zinc-900 border border-zinc-700 px-2 py-0.5 text-cyan-200"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
            {c.sound_note && (
              <p>
                <span className="font-semibold text-zinc-200">Sound:</span> {c.sound_note}
              </p>
            )}
            {c.forbidden_rules && (
              <p>
                <span className="font-semibold text-amber-200">Larangan:</span> {c.forbidden_rules}
              </p>
            )}
          </div>
        )}

        {c.score_reasons.length > 0 && (
          <details className="group mt-3 border-t border-white/[0.06] pt-1">
            <summary className="list-none inline-flex min-h-[44px] items-center gap-1.5 rounded-md text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 [&::-webkit-details-marker]:hidden">
              <ChevronDown
                className="w-4 h-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                aria-hidden="true"
              />
              Kenapa skor {c.profit_score}?
            </summary>
            <ul className="mb-1 space-y-1 text-xs text-zinc-300 list-disc pl-4">
              {c.score_reasons.map((r, idx) => (
                <li key={idx}>{r}</li>
              ))}
            </ul>
          </details>
        )}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              disabled={isCardBusy}
              onClick={() => handleEditIntoForm(c)}
              aria-label={`Edit campaign ${c.title}`}
              title="Edit"
              className={iconButtonClass}
            >
              <Edit3 className="w-4 h-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={isCardBusy}
              onClick={() =>
                void handleQuickStatusChange(c, c.status === 'completed' ? 'active' : 'completed')
              }
              aria-label={c.status === 'completed' ? `Aktifkan lagi ${c.title}` : `Tandai selesai ${c.title}`}
              title={c.status === 'completed' ? 'Aktifkan Lagi' : 'Tandai Selesai'}
              className={iconButtonClass}
            >
              {c.status === 'completed' ? (
                <RotateCcw className="w-4 h-4" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              )}
            </Button>
            {c.source_url && (
              <a
                href={c.source_url}
                target="_blank"
                rel="noreferrer"
                aria-label={`Buka VOD sumber ${c.title}`}
                title="Buka VOD"
                className={iconButtonClass}
              >
                <ExternalLink className="w-4 h-4 text-cyan-400" aria-hidden="true" />
              </a>
            )}
            <Button
              type="button"
              variant="outline"
              disabled={isCardBusy}
              onClick={() => void handleDelete(c)}
              aria-label={`Hapus campaign ${c.title}`}
              title="Hapus"
              className={`${iconButtonClass} text-rose-300 hover:bg-rose-950 hover:border-rose-500/50 hover:text-rose-100 focus-visible:ring-rose-400`}
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
            </Button>
          </div>

          {/* Directional arrow marks step handoff from 01 Campaign to 02 Buat klip */}
          <Button
            type="button"
            onClick={() => onSelectCampaign(c)}
            className={`min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs sm:text-sm cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 ${
              featured ? 'h-12 px-5' : 'h-11 px-4'
            }`}
          >
            {isSelectedForWork ? 'Lanjut di Buat Klip →' : 'Garap Campaign →'}
          </Button>
        </div>
      </>
    );

    if (featured) {
      return (
        <div
          key={c.id}
          style={enterStyle}
          className="anim-fade-up rounded-2xl p-px bg-linear-to-br from-violet-500 via-violet-500/30 to-pink-400 shadow-[0_0_48px_-16px_rgba(139,92,246,0.7)]"
        >
          <article
            aria-label={`Top pick: ${c.title}`}
            className={`relative overflow-hidden rounded-[15px] p-5 sm:p-6 ${
              isSelectedForWork ? 'bg-[#171528]' : 'bg-[#12121A]'
            }`}
          >
            {body}
          </article>
        </div>
      );
    }

    return (
      <article
        key={c.id}
        style={enterStyle}
        className={`anim-fade-up relative overflow-hidden rounded-2xl border p-4 sm:p-5 transition-[translate,border-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_32px_-16px_rgba(139,92,246,0.45)] motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${
          isSelectedForWork
            ? 'border-violet-400 bg-[#171528]'
            : 'border-white/[0.1] bg-[#12121A] hover:border-white/20'
        }`}
      >
        {body}
      </article>
    );
  };

  const previewMeta = tierMeta(livePreview.tier);
  const PreviewIcon = previewMeta.Icon;
  const isGeminiActive = (config?.llm_provider || 'gemini').toLowerCase() === 'gemini';

  return (
    <section aria-labelledby="campaign-hub-heading" className="w-full max-w-7xl mx-auto space-y-5 pb-24 sm:pb-0">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <h1
            id="campaign-hub-heading"
            className="font-headline text-2xl sm:text-3xl font-extrabold tracking-tight text-zinc-100"
          >
            Campaign Hub &amp; Skor Cuan
          </h1>
          <p className="text-sm text-zinc-300 max-w-2xl">
            Ranking campaign dari Motion Klip, TernakKlip, AyoKlip, Konten.com, atau Discord berdasarkan CPM, sisa budget, dan cap sebelum mulai potong VOD.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            onClick={() => void loadCampaigns()}
            disabled={isLoadingList}
            aria-label="Muat ulang daftar campaign"
            className="min-h-[44px] min-w-[44px] h-11 px-3.5 rounded-xl border-white/15 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white gap-2 text-xs sm:text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
          >
            <RefreshCw className={`w-4 h-4 ${isLoadingList ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span className="hidden sm:inline">Muat Ulang</span>
          </Button>
          <Button
            type="button"
            onClick={openNewForm}
            className="hidden sm:inline-flex min-h-[44px] h-11 px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white gap-2 text-xs sm:text-sm font-bold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Tambah Campaign</span>
          </Button>
        </div>
      </div>

      <dl aria-label="Ringkasan campaign" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            id: 'total',
            label: 'Total Campaign',
            value: String(boardStats.total),
            sub: `${boardStats.activeCount} aktif · ${boardStats.workingCount} digarap`,
            Icon: Layers,
            iconClass: 'text-violet-400',
          },
          {
            id: 'green',
            label: 'Hijau · Gas',
            value: String(boardStats.greenCount),
            sub: 'Skor 70 ke atas, layak digarap',
            Icon: CheckCircle2,
            iconClass: 'text-emerald-400',
          },
          {
            id: 'deadline',
            label: 'Deadline Terdekat',
            value: boardStats.nearest ? boardStats.nearest.info.label : '-',
            sub: boardStats.nearest ? boardStats.nearest.campaign.title : 'Belum ada deadline aktif',
            Icon: Clock,
            iconClass: boardStats.nearest?.info.urgent ? 'text-rose-400' : 'text-pink-400',
          },
          {
            id: 'cpm',
            label: 'Rata-rata CPM',
            value: boardStats.avgCpm > 0 ? formatIdr(boardStats.avgCpm) : '-',
            sub: 'per 1.000 views',
            Icon: TrendingUp,
            iconClass: 'text-cyan-400',
          },
        ].map(({ id, label, value, sub, Icon, iconClass }) => (
          <div key={id} className="min-w-0 rounded-2xl border border-white/[0.08] bg-[#12121A] p-3.5 sm:p-4">
            <dt className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
              <Icon className={`w-3.5 h-3.5 shrink-0 ${iconClass}`} aria-hidden="true" />
              {label}
            </dt>
            <dd className="mt-1.5 truncate font-mono text-lg sm:text-2xl font-bold text-zinc-100">{value}</dd>
            <dd className="mt-0.5 truncate text-xs text-zinc-400">{sub}</dd>
          </div>
        ))}
      </dl>

      <div
        aria-label="Sync Campaign dari Browser Lokal"
        className="rounded-2xl border border-white/[0.1] bg-[#12121A] p-4 space-y-3"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Globe className="w-4 h-4 text-zinc-300 shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-bold text-zinc-100">
                Sync Platform Browser (Read-Only)
              </h2>
              {isLoadingSyncStatus ? (
                <span className="text-xs text-zinc-300">Memeriksa profil lokal...</span>
              ) : syncStatusError ? (
                <span className="text-xs font-medium text-rose-200">Status sync gagal dimuat</span>
              ) : syncStatus && !syncStatus.playwright_installed ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-950/70 px-2 py-0.5 text-xs font-semibold text-amber-100">
                  <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                  Playwright belum terpasang
                </span>
              ) : syncStatus?.login_browser_open || isWaitingLoginClose ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-950/70 px-2 py-0.5 text-xs font-semibold text-amber-100">
                  <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                  Browser login terbuka — login lalu tutup jendela untuk auto-sync
                </span>
              ) : syncStatus?.profile_exists ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-950/70 px-2 py-0.5 text-xs font-semibold text-emerald-100">
                  <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Profil sesi tersimpan
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-xs font-medium text-zinc-300">
                  Belum ada sesi login
                </span>
              )}
              <details className="relative">
                <summary
                  aria-label="Info profil sync"
                  className="list-none min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 [&::-webkit-details-marker]:hidden"
                >
                  <Info className="w-4 h-4" aria-hidden="true" />
                </summary>
                <p className="absolute left-0 top-full z-20 mt-1 w-72 rounded-xl border border-white/10 bg-[#151520] p-3 text-xs text-zinc-300 shadow-xl">
                  Profil Chromium tersimpan lokal di <code className="text-zinc-200">backend/.playwright_profile/</code>. Jika terkena halaman login atau Cloudflare, proses berhenti otomatis agar Anda login manual dulu.
                </p>
              </details>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <label htmlFor="sync-platform-select" className="sr-only">
                Pilih platform sync
              </label>
              <select
                id="sync-platform-select"
                value={syncPlatform}
                onChange={(e) => {
                  setSyncPlatform(e.target.value as SyncPlatformId);
                  setSyncUrlOverride('');
                }}
                disabled={isSyncing || isOpeningLogin}
                className="min-h-[44px] h-11 w-full sm:w-auto rounded-xl border border-white/15 bg-zinc-900 px-3 text-xs sm:text-sm font-medium text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                <option value="motion_klip">Motion Klip</option>
                <option value="ternakklip">TernakKlip</option>
              </select>

              <Button
                type="button"
                variant="outline"
                onClick={() => setShowSyncUrlInput((prev) => !prev)}
                aria-expanded={showSyncUrlInput}
                aria-controls="sync-url-override-panel"
                className="min-h-[44px] h-11 px-3 rounded-xl border-white/15 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white gap-1.5 text-xs font-semibold cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                <Link2 className="w-4 h-4" aria-hidden="true" />
                <span>URL</span>
              </Button>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleOpenSyncLogin()}
                disabled={isOpeningLogin || isSyncing}
                className="min-h-[44px] h-11 flex-1 sm:flex-initial px-3.5 rounded-xl border-white/15 bg-zinc-900 text-zinc-100 hover:bg-zinc-800 hover:text-white gap-2 text-xs sm:text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                <LogIn className="w-4 h-4" aria-hidden="true" />
                <span>{isOpeningLogin ? 'Membuka...' : 'Login Browser'}</span>
              </Button>

              <Button
                type="button"
                onClick={() => void handleRunSyncNow()}
                disabled={isSyncing || isOpeningLogin}
                className="min-h-[44px] h-11 flex-1 sm:flex-initial px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white gap-2 text-xs sm:text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
              >
                <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span>{isSyncing ? 'Menyinkronkan...' : 'Sync Now'}</span>
              </Button>
            </div>
          </div>
        </div>

        {showSyncUrlInput && (
          <div
            id="sync-url-override-panel"
            className="flex flex-col sm:flex-row sm:items-center gap-2 pt-2 border-t border-white/[0.08]"
          >
            <label htmlFor="sync-url-override" className="text-xs font-medium text-zinc-300 shrink-0">
              URL halaman campaign (opsional):
            </label>
            <Input
              id="sync-url-override"
              type="url"
              value={syncUrlOverride}
              onChange={(e) => setSyncUrlOverride(e.target.value)}
              placeholder={selectedSyncPlatformInfo.default_url}
              className="min-h-[44px] h-11 bg-zinc-950 border-white/15 text-zinc-100 placeholder:text-zinc-500 text-xs sm:text-sm"
            />
          </div>
        )}

        {syncStatus && !syncStatus.playwright_installed && (
          <div
            role="status"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-950/40 px-3 py-2.5 text-xs text-amber-100"
          >
            <div className="min-w-0 space-y-1">
              <p className="font-semibold">
                Dependensi sync browser belum dipasang. Smart Paste manual tetap bisa dipakai langsung.
              </p>
              <code className="block break-all rounded bg-zinc-950/80 px-2 py-1 text-[11px] text-amber-200">
                {syncStatus.install_hint}
              </code>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => void handleCopyInstallHint()}
              className="min-h-[44px] h-11 px-3 rounded-lg border-amber-400/40 bg-zinc-950/70 text-amber-100 hover:bg-amber-900/50 gap-1.5 text-xs font-semibold shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
            >
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Salin Perintah</span>
            </Button>
          </div>
        )}

        {isSyncing && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-white/10 bg-zinc-900/80 px-3 py-2 text-xs text-zinc-200"
          >
            Membuka {selectedSyncPlatformInfo.label} lewat profil lokal dan membaca daftar campaign...
          </div>
        )}

        {!isSyncing && lastSyncResult && (
          <div
            role="status"
            aria-live="polite"
            className={`flex items-start justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs ${
              lastSyncResult.status === 'ok'
                ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-100'
                : lastSyncResult.status === 'login_required' ||
                    lastSyncResult.status === 'blocked_challenge' ||
                    lastSyncResult.status === 'busy' ||
                    lastSyncResult.status === 'empty'
                  ? 'border-amber-500/40 bg-amber-950/40 text-amber-100'
                  : 'border-rose-500/40 bg-rose-950/40 text-rose-100'
            }`}
          >
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold">{lastSyncResult.message}</p>
              {lastSyncResult.status === 'ok' && (
                <p className="text-[11px] opacity-90">
                  Mode ekstraksi: {lastSyncResult.extraction_mode === 'llm_fallback' ? 'Fallback AI (selector berubah)' : 'Selector DOM'} | Total masuk: {lastSyncResult.synced_count} ({lastSyncResult.created_count} baru, {lastSyncResult.updated_count} diperbarui).
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setLastSyncResult(null)}
              aria-label="Tutup pesan status sync"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      <div className="space-y-4">
        <div className="rounded-2xl border border-white/[0.1] bg-[#12121A] p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Filter daftar campaign"
              className="-mx-1 flex min-w-0 items-center gap-2 overflow-x-auto px-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
            >
              {(
                [
                  { id: 'all', label: `Semua (${campaigns.length})` },
                  {
                    id: 'green',
                    label: `Hijau / Gas (${campaigns.filter((c) => c.profit_tier === 'green').length})`,
                  },
                  { id: 'active', label: 'Aktif' },
                  { id: 'working', label: 'Digarap' },
                  { id: 'completed', label: 'Selesai' },
                ] as ReadonlyArray<{ id: BoardFilter; label: string }>
              ).map((chip) => {
                const active = boardFilter === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setBoardFilter(chip.id)}
                    className={`min-h-[44px] shrink-0 whitespace-nowrap px-3.5 py-2 rounded-lg border text-xs sm:text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                      active
                        ? 'bg-violet-600 border-violet-500 text-white'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:text-white hover:bg-zinc-900'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full sm:w-64 shrink-0">
              <Search
                aria-hidden="true"
                className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <Input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari judul, kreator, #tag..."
                aria-label="Cari campaign"
                className="min-h-[44px] h-11 pl-9 pr-3 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 text-sm"
              />
            </div>
          </div>
        </div>

        {isLoadingList ? (
          <div role="status" className="space-y-4">
            <span className="sr-only">Memuat daftar campaign tersimpan...</span>
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                aria-hidden="true"
                className="rounded-2xl border border-white/[0.08] bg-[#12121A] p-4 sm:p-5 animate-pulse motion-reduce:animate-none"
              >
                <div className="flex items-start gap-4">
                  <div className="w-16 h-16 shrink-0 rounded-full bg-zinc-800" />
                  <div className="flex-1 space-y-2.5 pt-1">
                    <div className="h-3 w-32 rounded bg-zinc-800" />
                    <div className="h-5 w-3/4 rounded bg-zinc-800" />
                    <div className="h-3 w-24 rounded bg-zinc-800" />
                  </div>
                </div>
                <div className="mt-5 grid grid-cols-2 gap-3">
                  <div className="h-8 rounded bg-zinc-800" />
                  <div className="h-8 rounded bg-zinc-800" />
                </div>
                <div className="mt-5 h-2 w-full rounded-full bg-zinc-800" />
              </div>
            ))}
          </div>
        ) : listError ? (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/40 bg-rose-950/40 p-6 space-y-3"
          >
            <p className="text-sm font-semibold text-rose-200">Gagal memuat data campaign: {listError}</p>
            <Button
              type="button"
              variant="outline"
              onClick={() => void loadCampaigns()}
              className="min-h-[44px] h-11 px-4 rounded-lg border-rose-400/50 bg-rose-950 text-rose-100 hover:bg-rose-900 cursor-pointer"
            >
              Coba Muat Ulang
            </Button>
          </div>
        ) : filteredCampaigns.length === 0 ? (
          campaigns.length === 0 ? (
            <div className="anim-fade-up rounded-2xl border border-dashed border-white/[0.12] bg-[#12121A] px-6 py-10 sm:py-14 text-center">
              <svg viewBox="0 0 160 112" fill="none" aria-hidden="true" className="mx-auto h-28 w-40">
                <rect x="34" y="8" width="92" height="56" rx="12" fill="#151520" stroke="rgba(255,255,255,0.08)" transform="rotate(-8 80 36)" />
                <rect x="26" y="26" width="108" height="64" rx="14" fill="#1e1e2d" stroke="rgba(139,92,246,0.5)" />
                <circle cx="52" cy="58" r="14" stroke="#27272a" strokeWidth="5" />
                <circle cx="52" cy="58" r="14" stroke="#34d399" strokeWidth="5" strokeLinecap="round" strokeDasharray="88" strokeDashoffset="26" transform="rotate(-90 52 58)" />
                <rect x="74" y="46" width="44" height="7" rx="3.5" fill="#3f3f46" />
                <rect x="74" y="60" width="30" height="6" rx="3" fill="#27272a" />
                <rect x="74" y="72" width="38" height="4" rx="2" fill="#8b5cf6" />
                <path d="M136 18l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" fill="#f472b6" />
                <path d="M18 84l2 4 4 2-4 2-2 4-2-4-4-2 4-2z" fill="#22d3ee" />
              </svg>
              <h3 className="mt-5 font-headline text-lg sm:text-xl font-bold text-zinc-100">
                Papan campaign masih kosong
              </h3>
              <p className="mx-auto mt-2 max-w-md text-sm text-zinc-300">
                Tarik campaign langsung dari {selectedSyncPlatformInfo.label}, atau tempel brief manual. Skor cuan dihitung dan diurutkan otomatis.
              </p>
              <div className="mt-6 flex flex-col sm:flex-row justify-center gap-2">
                <Button
                  type="button"
                  onClick={() => void handleRunSyncNow()}
                  disabled={isSyncing || isOpeningLogin || syncStatus?.playwright_installed === false}
                  className="min-h-[44px] h-11 px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white gap-2 text-sm font-bold cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
                >
                  <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>{isSyncing ? 'Menyinkronkan...' : `Sync dari ${selectedSyncPlatformInfo.label}`}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={openNewForm}
                  className="min-h-[44px] h-11 px-4 rounded-xl border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white gap-2 text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Tempel Brief Manual</span>
                </Button>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-white/[0.08] bg-[#12121A] p-6 sm:p-8 space-y-3">
              <h3 className="font-headline text-lg font-bold text-zinc-100">
                Tidak ada campaign yang cocok dengan filter
              </h3>
              <p className="text-sm text-zinc-300">
                Ubah kata kunci pencarian atau tampilkan semua status campaign.
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setBoardFilter('all');
                  setSearchQuery('');
                }}
                className="min-h-[44px] h-11 px-4 rounded-lg border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-white cursor-pointer"
              >
                Reset Filter
              </Button>
            </div>
          )
        ) : (
          <div className="space-y-4">
            {topPick && renderCampaignCard(topPick, true, 0)}
            {otherCampaigns.length > 0 && (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
                {otherCampaigns.map((c, i) => renderCampaignCard(c, false, i + 1))}
              </div>
            )}
          </div>
        )}
      </div>

      {!isFormOpen && (
        <button
          type="button"
          onClick={openNewForm}
          aria-label="Tambah campaign"
          className="anim-fade-up sm:hidden fixed right-5 bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-40 inline-flex h-14 w-14 items-center justify-center rounded-full bg-violet-600 text-white shadow-[0_8px_24px_-6px_rgba(139,92,246,0.7)] hover:bg-violet-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
        >
          <Plus className="w-6 h-6" aria-hidden="true" />
        </button>
      )}

      {isFormOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end">
          <div
            aria-hidden="true"
            onClick={() => setIsFormOpen(false)}
            className="anim-fade-in absolute inset-0 bg-black/60 backdrop-blur-sm"
          />
          <div
            ref={formPanelRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="campaign-form-heading"
            tabIndex={-1}
            className="anim-sheet-up sm:anim-slide-in-right relative w-full max-h-[92dvh] overflow-y-auto overscroll-contain rounded-t-3xl border-t border-white/[0.1] bg-[#12121A] p-4 space-y-5 shadow-2xl focus:outline-none sm:h-dvh sm:max-h-none sm:max-w-[480px] sm:rounded-none sm:border-t-0 sm:border-l sm:p-5"
          >
            <div aria-hidden="true" className="mx-auto h-1.5 w-10 rounded-full bg-zinc-700 sm:hidden" />
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2
                  id="campaign-form-heading"
                  className="font-headline text-base sm:text-lg font-bold text-zinc-100"
                >
                  {form.editingId ? 'Edit Data Campaign' : 'Smart Paste Brief'}
                </h2>
                <div className="flex items-center gap-2">
                  {form.editingId && (
                    <button
                      type="button"
                      onClick={resetForm}
                      className="min-h-[44px] px-3 rounded-lg border border-zinc-700 bg-zinc-900 text-xs font-semibold text-zinc-200 hover:bg-zinc-800 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                    >
                      Batal Edit
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsFormOpen(false)}
                    aria-label="Tutup panel campaign"
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="campaign-platform" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                  Platform Sumber
                </label>
                <select
                  id="campaign-platform"
                  value={form.platform}
                  onChange={(e) => setForm((prev) => ({ ...prev, platform: e.target.value as CampaignPlatform }))}
                  className="w-full min-h-[44px] h-11 px-3 rounded-lg bg-zinc-950 border border-zinc-700 text-zinc-100 text-sm font-medium cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                >
                  {CAMPAIGN_PLATFORM_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="raw-brief-input" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                  Teks Brief atau Screenshot (Ctrl+V)
                </label>
                <textarea
                  id="raw-brief-input"
                  rows={4}
                  value={rawBrief}
                  onChange={(e) => setRawBrief(e.target.value)}
                  onPaste={handlePasteBriefArea}
                  placeholder="Tempel teks aturan campaign, link VOD YouTube, info CPM, sisa budget, atau tekan Ctrl+V untuk menempel screenshot brief..."
                  className="w-full rounded-lg bg-zinc-950 border border-zinc-700 p-3 text-sm text-zinc-100 placeholder-zinc-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 resize-y"
                />
              </div>

              {screenshotDataUrl && (
                <div className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-zinc-700 bg-zinc-950">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <img
                      src={screenshotDataUrl}
                      alt="Preview screenshot brief yang ditempel"
                      className="w-12 h-12 rounded object-cover border border-zinc-700 shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-zinc-200 truncate">{screenshotName}</p>
                      <p className="text-xs text-zinc-400">
                        {isGeminiActive ? 'Siap dibaca Gemini Vision' : 'Butuh provider Gemini untuk gambar'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setScreenshotDataUrl(null);
                      setScreenshotName('');
                    }}
                    aria-label="Hapus screenshot brief"
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-300 hover:text-white hover:bg-zinc-800 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) readImageFileToDataUrl(file);
                  e.target.value = '';
                }}
              />

              {!screenshotDataUrl && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(true);
                  }}
                  onDragLeave={() => setIsDraggingFile(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingFile(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) readImageFileToDataUrl(file);
                  }}
                  className={`w-full flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-5 text-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                    isDraggingFile
                      ? 'border-cyan-400 bg-cyan-500/10'
                      : 'border-zinc-700 bg-zinc-950 hover:border-zinc-500'
                  }`}
                >
                  <ImagePlus className="pointer-events-none w-6 h-6 text-cyan-400" aria-hidden="true" />
                  <span className="pointer-events-none text-sm font-semibold text-zinc-200">
                    {isDraggingFile ? 'Lepas untuk menempel screenshot' : 'Tarik screenshot brief ke sini'}
                  </span>
                  <span className="pointer-events-none text-xs text-zinc-400">
                    atau klik untuk pilih file · PNG/JPG/WebP maks 8 MB
                  </span>
                </button>
              )}

              <Button
                type="button"
                onClick={() => void handleExtractWithAi()}
                disabled={isParsing || (!rawBrief.trim() && !screenshotDataUrl)}
                className="w-full min-h-[44px] h-11 px-3 rounded-lg bg-zinc-100 text-zinc-950 hover:bg-white font-bold text-xs sm:text-sm gap-2 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                <ClipboardPaste className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{isParsing ? 'Membaca Brief...' : 'Ekstrak Brief (AI)'}</span>
              </Button>

              {!config?.has_gemini_key && !config?.has_openai_key && (
                <div className="p-3 rounded-lg border border-amber-500/40 bg-amber-950/60 text-xs text-amber-200 flex items-center justify-between gap-2">
                  <span>Isi API key Gemini/OpenAI jika ingin ekstraksi otomatis. Input manual tetap aktif.</span>
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="min-h-[44px] px-2.5 rounded-md border border-amber-400/50 bg-amber-900/50 font-semibold text-amber-100 hover:bg-amber-900 shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                  >
                    Pengaturan
                  </button>
                </div>
              )}
            </div>

            <form onSubmit={(e) => void handleSaveCampaign(e)} className="space-y-3 border-t border-white/[0.08] pt-4">
              <FormSection title="Dasar" hint="judul, kreator, deadline" defaultOpen>
                <div className="space-y-1.5">
                  <label htmlFor="campaign-title" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                    Judul Campaign <span className="text-rose-400">*</span>
                  </label>
                  <Input
                    id="campaign-title"
                    type="text"
                    required
                    value={form.title}
                    onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                    placeholder="Contoh: Podcast Deddy Corbuzier Ep. Baru"
                    className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="campaign-creator" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                      Kreator / Brand
                    </label>
                    <Input
                      id="campaign-creator"
                      type="text"
                      value={form.creator_name}
                      onChange={(e) => setForm((prev) => ({ ...prev, creator_name: e.target.value }))}
                      placeholder="Nama channel / brand"
                      className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="campaign-deadline" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                      Deadline (Opsional)
                    </label>
                    <Input
                      id="campaign-deadline"
                      type="datetime-local"
                      value={form.deadline_at}
                      onChange={(e) => setForm((prev) => ({ ...prev, deadline_at: e.target.value }))}
                      className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="campaign-source-url" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                    Link VOD Sumber (YouTube / Drive)
                  </label>
                  <Input
                    id="campaign-source-url"
                    type="url"
                    value={form.source_url}
                    onChange={(e) => setForm((prev) => ({ ...prev, source_url: e.target.value }))}
                    placeholder="https://www.youtube.com/watch?v=..."
                    className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono text-xs sm:text-sm"
                  />
                </div>
              </FormSection>

              <FormSection title="Angka Cuan" hint="CPM, budget, cap, pesaing" defaultOpen>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="campaign-cpm" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                      CPM / 1.000 Views (Rp)
                    </label>
                    <Input
                      id="campaign-cpm"
                      type="number"
                      min={0}
                      step={100}
                      value={form.cpm_idr}
                      onChange={(e) => setForm((prev) => ({ ...prev, cpm_idr: e.target.value }))}
                      placeholder="4500"
                      className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="campaign-budget-pct" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                      Sisa Budget (%)
                    </label>
                    <Input
                      id="campaign-budget-pct"
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      value={form.remaining_budget_pct}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          remaining_budget_pct: e.target.value,
                          budget_pct_known: e.target.value.trim() !== '',
                        }))
                      }
                      placeholder="100"
                      className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="campaign-cap" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                      Cap per Klip (Rp, 0 = bebas)
                    </label>
                    <Input
                      id="campaign-cap"
                      type="number"
                      min={0}
                      step={10000}
                      value={form.per_clip_cap_idr}
                      onChange={(e) => setForm((prev) => ({ ...prev, per_clip_cap_idr: e.target.value }))}
                      placeholder="0"
                      className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="campaign-competitors" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                      Clipper Pesaing (0 = belum tahu)
                    </label>
                    <Input
                      id="campaign-competitors"
                      type="number"
                      min={0}
                      step={1}
                      value={form.competitor_count}
                      onChange={(e) => setForm((prev) => ({ ...prev, competitor_count: e.target.value }))}
                      placeholder="0"
                      className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono"
                    />
                  </div>
                </div>
              </FormSection>

              <FormSection title="Aturan Brief" hint="durasi, hashtag, sound, larangan">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="campaign-min-dur" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                      Durasi Min (detik)
                    </label>
                    <Input
                      id="campaign-min-dur"
                      type="number"
                      min={0}
                      value={form.min_duration_sec}
                      onChange={(e) => setForm((prev) => ({ ...prev, min_duration_sec: e.target.value }))}
                      className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 font-mono"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="campaign-max-dur" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                      Durasi Maks (detik)
                    </label>
                    <Input
                      id="campaign-max-dur"
                      type="number"
                      min={0}
                      value={form.max_duration_sec}
                      onChange={(e) => setForm((prev) => ({ ...prev, max_duration_sec: e.target.value }))}
                      className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 font-mono"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="campaign-hashtags" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                    Hashtag Wajib
                  </label>
                  <Input
                    id="campaign-hashtags"
                    type="text"
                    value={form.hashtags_text}
                    onChange={(e) => setForm((prev) => ({ ...prev, hashtags_text: e.target.value }))}
                    placeholder="#podcastindo #klipviral"
                    className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 font-mono text-xs sm:text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="campaign-sound-note" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                      Catatan Sound / Musik
                    </label>
                    <Input
                      id="campaign-sound-note"
                      type="text"
                      value={form.sound_note}
                      onChange={(e) => setForm((prev) => ({ ...prev, sound_note: e.target.value }))}
                      placeholder="Contoh: Wajib sound resmi di TikTok"
                      className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 text-xs sm:text-sm"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="campaign-rules" className="block text-xs sm:text-sm font-semibold text-zinc-200">
                      Larangan Brief
                    </label>
                    <Input
                      id="campaign-rules"
                      type="text"
                      value={form.forbidden_rules}
                      onChange={(e) => setForm((prev) => ({ ...prev, forbidden_rules: e.target.value }))}
                      placeholder="Contoh: Dilarang potong konteks"
                      className="min-h-[44px] h-11 rounded-lg bg-zinc-950 border-zinc-700 text-zinc-100 placeholder-zinc-400 text-xs sm:text-sm"
                    />
                  </div>
                </div>
              </FormSection>

              <div className="sticky -bottom-4 sm:-bottom-5 z-10 -mx-4 sm:-mx-5 -mb-4 sm:-mb-5 border-t border-white/[0.08] bg-[#12121A]/95 backdrop-blur px-4 sm:px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-3">
                <div className="flex items-center gap-3">
                  <ScoreRing score={livePreview.score} tier={livePreview.tier} />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-zinc-300">Estimasi Skor Cuan</span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold font-mono ${previewMeta.badgeClass}`}
                      >
                        <PreviewIcon className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>{previewMeta.label}</span>
                      </span>
                    </div>
                    <p className="line-clamp-2 text-xs text-zinc-400">{livePreview.reasons[0]}</p>
                  </div>
                </div>

                <Button
                  type="submit"
                  disabled={isSaving || !form.title.trim()}
                  className="w-full min-h-[48px] h-12 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-sm sm:text-base cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300"
                >
                  {isSaving
                    ? 'Menyimpan...'
                    : form.editingId
                    ? 'Simpan Perubahan Campaign'
                    : 'Simpan ke Papan Ranking'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
