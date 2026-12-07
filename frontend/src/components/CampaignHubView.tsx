import { useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react';
import {
  BarChart3,
  Flame,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  AppConfig,
  Campaign,
  CampaignInput,
  CampaignStatus,
  CampaignSyncResult,
  CampaignSyncStatusResponse,
  SocialAccount,
  SyncPlatformId,
} from '../types';
import {
  cancelCampaignSyncLogin,
  createCampaign,
  deleteCampaign,
  enrichCampaignBrief,
  fetchCampaigns,
  fetchCampaignSyncStatus,
  fetchSocialAccounts,
  formatIdr,
  formatPlatformLabel,
  openCampaignSyncLoginBrowser,
  parseCampaignBrief,
  runCampaignSync,
  updateCampaign,
} from '../lib/api';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { CampaignCard } from './campaigns/CampaignCard';
import { CampaignFormDrawer } from './campaigns/CampaignFormDrawer';
import { CampaignSubmissionsDrawer } from './campaigns/CampaignSubmissionsDrawer';
import { CampaignSyncBar } from './campaigns/CampaignSyncBar';
import {
  INITIAL_FORM,
  computeClientProfitScore,
  extractNichesFromAccounts,
  getDeadlineInfo,
  isCampaignReady,
  matchCampaignNiches,
  parseHashtagInput,
  toDatetimeLocalValue,
  type CampaignFormState,
  type ScorePreview,
  type SortOption,
} from './campaigns/campaignUtils';

type FocusTab = 'all' | 'ready' | 'needs_brief' | 'niche_match';
type StatusScope = 'all' | 'green' | 'active' | 'working' | 'completed' | 'archived';

interface CampaignHubViewProps {
  config: AppConfig | null;
  activeCampaignId?: string | null;
  onSelectCampaign: (campaign: Campaign) => void;
  onOpenSettings: () => void;
}

function campaignToFormState(c: Campaign): CampaignFormState {
  return {
    editingId: c.id,
    platform: c.platform,
    title: c.title,
    creator_name: c.creator_name || '',
    source_url: c.source_url || '',
    campaign_url: c.campaign_url || '',
    discord_url: c.discord_url || '',
    personal_notes: c.personal_notes || '',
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
  };
}

export const CampaignHubView: FC<CampaignHubViewProps> = ({
  config,
  activeCampaignId,
  onSelectCampaign,
  onOpenSettings,
}) => {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [isLoadingList, setIsLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  const [rawBrief, setRawBrief] = useState('');
  const [screenshotDataUrl, setScreenshotDataUrl] = useState<string | null>(null);
  const [screenshotName, setScreenshotName] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [isEnriching, setIsEnriching] = useState(false);
  const [enrichingCardId, setEnrichingCardId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [busyCardId, setBusyCardId] = useState<string | null>(null);

  const [form, setForm] = useState<CampaignFormState>(INITIAL_FORM);
  const [enrichTarget, setEnrichTarget] = useState<Campaign | null>(null);
  const [discordChannelUrl, setDiscordChannelUrl] = useState('');
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [submissionsCampaign, setSubmissionsCampaign] = useState<Campaign | null>(null);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [focusTab, setFocusTab] = useState<FocusTab>('all');
  const [statusScope, setStatusScope] = useState<StatusScope>('all');
  const [sortBy, setSortBy] = useState<SortOption>('score');
  const [searchQuery, setSearchQuery] = useState('');
  const [socialAccounts, setSocialAccounts] = useState<SocialAccount[]>([]);

  const [syncPlatform, setSyncPlatform] = useState<SyncPlatformId>('motion_klip');
  const [syncUrlOverride, setSyncUrlOverride] = useState('');
  const [showSyncUrlInput, setShowSyncUrlInput] = useState(false);
  const [syncStatus, setSyncStatus] = useState<CampaignSyncStatusResponse | null>(null);
  const [isLoadingSyncStatus, setIsLoadingSyncStatus] = useState(true);
  const [syncStatusError, setSyncStatusError] = useState<string | null>(null);
  const [isOpeningLogin, setIsOpeningLogin] = useState(false);
  const [isCancellingLogin, setIsCancellingLogin] = useState(false);
  const [isWaitingLoginClose, setIsWaitingLoginClose] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncResult, setLastSyncResult] = useState<CampaignSyncResult | null>(null);

  const isSyncingRef = useRef(false);
  const syncTargetRef = useRef<{ platform: SyncPlatformId; url: string }>({
    platform: 'motion_klip',
    url: '',
  });
  useEffect(() => {
    syncTargetRef.current = {
      platform: syncPlatform,
      url: syncUrlOverride.trim(),
    };
  }, [syncPlatform, syncUrlOverride]);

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
        if (active) setIsLoadingList(false);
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
        if (active) setIsLoadingSyncStatus(false);
      });

    fetchSocialAccounts()
      .then((res) => {
        if (active) setSocialAccounts(res.accounts || []);
      })
      .catch(() => {});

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
          if (nextStatus.login_browser_open) return;

          setIsWaitingLoginClose(false);
          if (nextStatus.last_login_error) {
            toast.error(`Login browser error: ${nextStatus.last_login_error}`);
          } else if (nextStatus.playwright_installed && nextStatus.profile_exists) {
            const target = syncTargetRef.current;
            if (target.platform !== 'discord' || target.url) {
              void runSyncForPlatform(target.platform, target.url || undefined);
            }
          }
        })
        .catch(() => {
          // Ignore transient polling errors while login window is closing.
        });
    }, 1500);
    return () => window.clearInterval(timer);
  }, [isWaitingLoginClose, runSyncForPlatform]);

  useEffect(() => {
    if (!isSyncing) return;
    const timer = window.setInterval(() => {
      void fetchCampaignSyncStatus()
        .then((nextStatus) => {
          setSyncStatus(nextStatus);
        })
        .catch(() => {});
    }, 1200);
    return () => window.clearInterval(timer);
  }, [isSyncing]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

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
    reader.onerror = () => toast.error('Gagal membaca file gambar screenshot.');
    reader.readAsDataURL(file);
  };

  const resetForm = () => {
    setForm(INITIAL_FORM);
    setEnrichTarget(null);
    setDiscordChannelUrl('');
    setRawBrief('');
    setScreenshotDataUrl(null);
    setScreenshotName('');
  };

  const openNewForm = () => {
    resetForm();
    setIsFormOpen(true);
  };

  const handleEditIntoForm = (c: Campaign) => {
    setEnrichTarget(null);
    setDiscordChannelUrl(c.discord_url || '');
    setForm(campaignToFormState(c));
    setRawBrief(c.raw_brief || '');
    setScreenshotDataUrl(null);
    setScreenshotName('');
    setIsFormOpen(true);
  };

  const handleOpenEnrichDrawer = (c: Campaign) => {
    setEnrichTarget(c);
    setDiscordChannelUrl(c.discord_url && c.discord_url.includes('/channels/') ? c.discord_url : '');
    setForm(campaignToFormState(c));
    setRawBrief('');
    setScreenshotDataUrl(null);
    setScreenshotName('');
    setIsFormOpen(true);
  };

  const syncUpdatedCampaignInState = (updated: Campaign) => {
    setCampaigns((prev) =>
      prev
        .map((item) => (item.id === updated.id ? updated : item))
        .sort((a, b) => b.profit_score - a.profit_score)
    );
    setForm(campaignToFormState(updated));
    setEnrichTarget(updated);
  };

  const handleExtractWithAi = async () => {
    if (!rawBrief.trim() && !screenshotDataUrl) {
      toast.error('Tempel teks brief atau screenshot campaign terlebih dahulu.');
      return;
    }
    if (!config?.has_gemini_key && !config?.has_openai_key) {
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
        campaign_url: c.campaign_url || prev.campaign_url,
        discord_url: c.discord_url || prev.discord_url,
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

  const runEnrichRequest = async (
    target: Campaign,
    payload: { raw_text?: string; image_base64?: string; discord_url?: string }
  ) => {
    setIsEnriching(true);
    setEnrichingCardId(target.id);
    try {
      const res = await enrichCampaignBrief(target.id, payload);
      if (res.status === 'ok') {
        syncUpdatedCampaignInState(res.campaign);
        toast.success(res.message);
        setIsFormOpen(false);
      } else if (res.status === 'login_required' || res.status === 'blocked_challenge') {
        toast.warning(res.message);
      } else {
        toast.error(res.message);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal melengkapi brief campaign.');
    } finally {
      setIsEnriching(false);
      setEnrichingCardId(null);
    }
  };

  const handleEnrichWithBrief = async () => {
    if (!enrichTarget) return;
    if (!rawBrief.trim() && !screenshotDataUrl) {
      toast.error('Tempel teks atau screenshot dari Discord terlebih dahulu.');
      return;
    }
    if (!config?.has_gemini_key && !config?.has_openai_key) {
      toast.error('API key LLM belum diisi. Buka Pengaturan untuk mengisi key Gemini atau OpenAI.');
      return;
    }
    await runEnrichRequest(enrichTarget, {
      raw_text: rawBrief,
      image_base64: screenshotDataUrl || undefined,
      discord_url: discordChannelUrl.trim() || undefined,
    });
  };

  const handleEnrichWithDiscordUrl = async () => {
    if (!enrichTarget) return;
    if (!discordChannelUrl.trim()) {
      toast.error('Tempel URL channel Discord terlebih dahulu.');
      return;
    }
    if (!config?.has_gemini_key && !config?.has_openai_key) {
      toast.error('API key LLM belum diisi. Buka Pengaturan untuk mengisi key Gemini atau OpenAI.');
      return;
    }
    await runEnrichRequest(enrichTarget, { discord_url: discordChannelUrl.trim() });
  };

  const handleQuickDiscordFetch = async (c: Campaign) => {
    if (!c.discord_url) return;
    if (!config?.has_gemini_key && !config?.has_openai_key) {
      toast.error('API key LLM belum diisi. Buka Pengaturan untuk mengisi key Gemini atau OpenAI.');
      return;
    }
    await runEnrichRequest(c, { discord_url: c.discord_url });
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
      campaign_url: form.campaign_url.trim(),
      discord_url: form.discord_url.trim(),
      personal_notes: form.personal_notes.trim(),
      cpm_idr: Math.max(0, Math.round(Number(form.cpm_idr) || 0)),
      total_budget_idr: Math.max(0, Math.round(Number(form.total_budget_idr) || 0)),
      remaining_budget_pct: budgetKnown
        ? Math.min(100, Math.max(0, Number(form.remaining_budget_pct) || 0))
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
          prev.map((item) => (item.id === updated.id ? updated : item)).sort((a, b) => b.profit_score - a.profit_score)
        );
        toast.success(`Campaign "${updated.title}" diperbarui.`);
      } else {
        const created = await createCampaign(payload);
        setCampaigns((prev) => [created, ...prev].sort((a, b) => b.profit_score - a.profit_score));
        toast.success(`Campaign "${created.title}" disimpan (Skor ${created.profit_score}/100).`);
      }
      resetForm();
      setIsFormOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan campaign.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleQuickStatusChange = async (campaign: Campaign, nextStatus: CampaignStatus) => {
    setBusyCardId(campaign.id);
    try {
      const updated = await updateCampaign(campaign.id, { status: nextStatus });
      setCampaigns((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      const labelMap: Record<CampaignStatus, string> = {
        active: 'diaktifkan lagi',
        working: 'ditandai sedang digarap',
        completed: 'ditandai selesai',
        archived: 'diarsipkan',
      };
      toast.success(`"${updated.title}" ${labelMap[nextStatus]}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengubah status campaign.');
    } finally {
      setBusyCardId(null);
    }
  };

  const handleDelete = async (campaign: Campaign) => {
    if (!window.confirm(`Hapus campaign "${campaign.title}"?`)) return;
    setBusyCardId(campaign.id);
    try {
      await deleteCampaign(campaign.id);
      setCampaigns((prev) => prev.filter((item) => item.id !== campaign.id));
      if (form.editingId === campaign.id) {
        resetForm();
        setIsFormOpen(false);
      }
      toast.success(`Campaign "${campaign.title}" dihapus.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menghapus campaign.');
    } finally {
      setBusyCardId(null);
    }
  };

  const handleOpenSyncLogin = async () => {
    setIsOpeningLogin(true);
    try {
      const res = await openCampaignSyncLoginBrowser({
        platform: syncPlatform,
        url: syncUrlOverride.trim() || undefined,
      });
      if (res.status === 'browser_opened') {
        setIsWaitingLoginClose(true);
        toast.info(res.message);
      } else if (res.status === 'playwright_missing') {
        toast.error(res.message);
      } else {
        toast.warning(res.message);
      }
      await loadSyncStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal membuka browser login.');
    } finally {
      setIsOpeningLogin(false);
    }
  };

  const handleCancelSyncLogin = async () => {
    setIsCancellingLogin(true);
    try {
      const res = await cancelCampaignSyncLogin();
      setIsWaitingLoginClose(false);
      toast.info(res.message);
      window.setTimeout(() => {
        void loadSyncStatus();
      }, 700);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menutup browser login.');
    } finally {
      setIsCancellingLogin(false);
    }
  };

  const handleCopyInstallHint = async () => {
    const hint = syncStatus?.install_hint;
    if (!hint) return;
    try {
      await navigator.clipboard.writeText(hint);
      toast.success('Perintah instalasi disalin.');
    } catch {
      toast.info(hint);
    }
  };

  const selectedSyncPlatformInfo = useMemo(() => {
    const found = syncStatus?.platforms.find((p) => p.id === syncPlatform);
    if (found) return found;
    return {
      id: syncPlatform,
      label: formatPlatformLabel(syncPlatform),
      default_url:
        syncPlatform === 'motion_klip'
          ? 'https://www.motionklip.online/explore'
          : syncPlatform === 'ternakklip'
            ? 'https://app.ternakklip.com'
            : 'https://discord.com/app',
    };
  }, [syncStatus, syncPlatform]);

  const boardStats = useMemo(() => {
    const visible = campaigns.filter((c) => c.status !== 'archived');
    const readyCount = visible.filter((c) => isCampaignReady(c)).length;
    const needsBriefCount = visible.length - readyCount;
    const greenCount = visible.filter((c) => c.profit_tier === 'green').length;
    const cpmItems = visible.filter((c) => c.cpm_idr > 0);
    const avgCpm = cpmItems.length
      ? Math.round(cpmItems.reduce((sum, c) => sum + c.cpm_idr, 0) / cpmItems.length)
      : 0;

    // Real opportunity pick: active/working campaign with highest CPM among lower competition.
    const lowCompBest = [...visible]
      .filter((c) => c.cpm_idr >= 4000 && c.competitor_count > 0 && c.competitor_count <= 150)
      .sort((a, b) => b.cpm_idr / Math.max(1, b.competitor_count) - a.cpm_idr / Math.max(1, a.competitor_count))[0];

    const urgentBudgetGood = [...visible]
      .filter((c) => {
        const d = getDeadlineInfo(c.deadline_at, nowMs);
        return d && d.hours > 0 && d.hours <= 48 && c.remaining_budget_pct >= 50;
      })
      .sort((a, b) => b.profit_score - a.profit_score)[0];

    let submittedCount = 0;
    let totalTrackedViews = 0;
    let estimatedPayoutIdr = 0;
    let paidPayoutIdr = 0;
    for (const c of campaigns) {
      if (!c.submission_stats) continue;
      submittedCount += c.submission_stats.submitted_count;
      totalTrackedViews += c.submission_stats.total_views;
      estimatedPayoutIdr += c.submission_stats.estimated_payout_idr;
      paidPayoutIdr += c.submission_stats.paid_idr;
    }

    return {
      total: visible.length,
      readyCount,
      needsBriefCount,
      greenCount,
      archivedCount: campaigns.length - visible.length,
      avgCpm,
      lowCompBest,
      urgentBudgetGood,
      submittedCount,
      totalTrackedViews,
      estimatedPayoutIdr,
      paidPayoutIdr,
    };
  }, [campaigns, nowMs]);

  const handleCampaignUpdated = useCallback((updated: Campaign) => {
    setCampaigns((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    setSubmissionsCampaign((prev) => (prev && prev.id === updated.id ? updated : prev));
  }, []);

  const activeNiches = useMemo(() => extractNichesFromAccounts(socialAccounts), [socialAccounts]);

  const nicheMatchedCount = useMemo(() => {
    if (activeNiches.length === 0) return 0;
    return campaigns.filter((c) => c.status !== 'archived' && matchCampaignNiches(c, activeNiches).length > 0).length;
  }, [campaigns, activeNiches]);

  const filteredCampaigns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = campaigns.filter((c) => {
      if (statusScope === 'archived') {
        if (c.status !== 'archived') return false;
      } else {
        if (c.status === 'archived') return false;
        if (statusScope === 'green' && c.profit_tier !== 'green') return false;
        if (
          (statusScope === 'active' || statusScope === 'working' || statusScope === 'completed') &&
          c.status !== statusScope
        ) {
          return false;
        }
      }

      if (focusTab === 'ready' && !isCampaignReady(c)) return false;
      if (focusTab === 'needs_brief' && isCampaignReady(c)) return false;
      if (focusTab === 'niche_match' && matchCampaignNiches(c, activeNiches).length === 0) return false;

      if (!q) return true;
      const haystack = [
        c.title,
        c.creator_name,
        formatPlatformLabel(c.platform),
        c.forbidden_rules,
        c.sound_note,
        c.personal_notes,
        ...c.required_hashtags,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === 'cpm') return b.cpm_idr - a.cpm_idr || b.profit_score - a.profit_score;
      if (sortBy === 'competitors') {
        const ac = a.competitor_count > 0 ? a.competitor_count : 999999;
        const bc = b.competitor_count > 0 ? b.competitor_count : 999999;
        return ac - bc || b.cpm_idr - a.cpm_idr;
      }
      if (sortBy === 'deadline') {
        const ad = a.deadline_at ? Date.parse(a.deadline_at) : Number.MAX_SAFE_INTEGER;
        const bd = b.deadline_at ? Date.parse(b.deadline_at) : Number.MAX_SAFE_INTEGER;
        return ad - bd || b.profit_score - a.profit_score;
      }
      return b.profit_score - a.profit_score;
    });
    return sorted;
  }, [campaigns, focusTab, statusScope, searchQuery, sortBy, activeNiches]);

  const firstCampaign = filteredCampaigns[0];
  const topPick =
    statusScope !== 'archived' && sortBy === 'score' && !searchQuery.trim() && firstCampaign && firstCampaign.profit_score >= 45
      ? firstCampaign
      : null;
  const otherCampaigns = topPick ? filteredCampaigns.slice(1) : filteredCampaigns;

  return (
    <section aria-labelledby="campaign-hub-heading" className="w-full max-w-7xl mx-auto space-y-5 pb-24 sm:pb-0">
      {/* Studio Command Header + Inline Telemetry */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-1">
        <div className="space-y-2 min-w-0">
          <h1
            id="campaign-hub-heading"
            className="font-headline text-2xl sm:text-3xl font-extrabold tracking-tight text-zinc-100"
          >
            Campaign Hub
          </h1>
          <p className="text-sm text-zinc-300 max-w-2xl">
            Tarik campaign lewat browser lokal, cek skor cuan, lalu langsung potong VOD di studio.
          </p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-xs font-mono text-zinc-300">
            <span>
              Aktif: <strong className="text-zinc-100">{boardStats.total}</strong>
            </span>
            <span>
              Siap garap: <strong className="text-emerald-300">{boardStats.readyCount}</strong>
            </span>
            <span>
              Skor hijau: <strong className="text-cyan-300">{boardStats.greenCount}</strong>
            </span>
            {boardStats.avgCpm > 0 && (
              <span>
                Rata CPM: <strong className="text-amber-300">{formatIdr(boardStats.avgCpm)}</strong>
              </span>
            )}
          </div>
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
            <span>Tambah Manual</span>
          </Button>
        </div>
      </div>

      {boardStats.submittedCount > 0 && (
        <div
          aria-label="Ringkasan portfolio cuan"
          className="rounded-2xl border border-emerald-500/25 bg-[#12121A] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <span className="inline-flex items-center gap-1.5 font-bold text-emerald-300">
            <BarChart3 className="w-4 h-4 shrink-0" aria-hidden="true" />
            Portfolio Cuan
          </span>
          <div className="flex flex-wrap items-center gap-4 font-mono text-zinc-200">
            <span>
              Klip disubmit: <strong className="text-white">{boardStats.submittedCount}</strong>
            </span>
            <span>
              Total views:{' '}
              <strong className="text-white">{boardStats.totalTrackedViews.toLocaleString('id-ID')}</strong>
            </span>
            <span>
              Estimasi cuan:{' '}
              <strong className="text-cyan-300">{formatIdr(boardStats.estimatedPayoutIdr)}</strong>
            </span>
            <span>
              Sudah cair:{' '}
              <strong className="text-emerald-300">{formatIdr(boardStats.paidPayoutIdr)}</strong>
            </span>
          </div>
        </div>
      )}

      <CampaignSyncBar
        syncPlatform={syncPlatform}
        onChangePlatform={(platform) => {
          setSyncPlatform(platform);
          setSyncUrlOverride('');
        }}
        syncUrlOverride={syncUrlOverride}
        onChangeSyncUrlOverride={setSyncUrlOverride}
        showSyncUrlInput={showSyncUrlInput}
        onToggleSyncUrlInput={() => setShowSyncUrlInput((prev) => !prev)}
        syncStatus={syncStatus}
        isLoadingSyncStatus={isLoadingSyncStatus}
        syncStatusError={syncStatusError}
        isOpeningLogin={isOpeningLogin}
        isCancellingLogin={isCancellingLogin}
        isWaitingLoginClose={isWaitingLoginClose}
        isSyncing={isSyncing}
        lastSyncResult={lastSyncResult}
        onDismissResult={() => setLastSyncResult(null)}
        selectedSyncPlatformInfo={selectedSyncPlatformInfo}
        onOpenSyncLogin={() => void handleOpenSyncLogin()}
        onCancelSyncLogin={() => void handleCancelSyncLogin()}
        onRunSyncNow={() => void runSyncForPlatform(syncPlatform, syncUrlOverride.trim() || undefined)}
        onCopyInstallHint={() => void handleCopyInstallHint()}
      />

      {(boardStats.lowCompBest || boardStats.urgentBudgetGood) && (
        <div
          aria-label="Radar Peluang Campaign"
          className="rounded-2xl border border-amber-500/30 bg-[#12121A] px-4 py-3 flex flex-wrap items-center gap-2.5 text-xs"
        >
          <span className="inline-flex items-center gap-1.5 font-bold text-amber-300">
            <Flame className="w-4 h-4 shrink-0" aria-hidden="true" />
            Peluang Cepat:
          </span>
          {boardStats.lowCompBest && (
            <button
              type="button"
              onClick={() => setSearchQuery(boardStats.lowCompBest.title)}
              className="min-h-[44px] rounded-lg border border-emerald-500/40 bg-emerald-950/50 px-3 py-1.5 text-emerald-100 hover:bg-emerald-900/60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              Saingan sepi: <strong>{boardStats.lowCompBest.title}</strong> ({formatIdr(boardStats.lowCompBest.cpm_idr)} · {boardStats.lowCompBest.competitor_count} pesaing)
            </button>
          )}
          {boardStats.urgentBudgetGood && boardStats.urgentBudgetGood.id !== boardStats.lowCompBest?.id && (
            <button
              type="button"
              onClick={() => setSearchQuery(boardStats.urgentBudgetGood.title)}
              className="min-h-[44px] rounded-lg border border-amber-500/40 bg-amber-950/50 px-3 py-1.5 text-amber-100 hover:bg-amber-900/60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
            >
              Deadline dekat: <strong>{boardStats.urgentBudgetGood.title}</strong>
            </button>
          )}
        </div>
      )}

      <div className="space-y-4">
        <div className="rounded-2xl border border-white/[0.1] bg-[#12121A] p-3.5 sm:p-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Filter utama campaign"
              className="-mx-1 flex min-w-0 items-center gap-2 overflow-x-auto px-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
            >
              {(
                [
                  { id: 'all', label: `Semua (${boardStats.total})` },
                  { id: 'ready', label: `Siap Garap (${boardStats.readyCount})` },
                  { id: 'needs_brief', label: `Butuh Brief (${boardStats.needsBriefCount})` },
                  ...(activeNiches.length > 0
                    ? [{ id: 'niche_match' as FocusTab, label: `Cocok Profil (${nicheMatchedCount})` }]
                    : []),
                ] as ReadonlyArray<{ id: FocusTab; label: string }>
              ).map((tab) => {
                const active = focusTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFocusTab(tab.id)}
                    className={`min-h-[44px] shrink-0 whitespace-nowrap px-3.5 py-2 rounded-xl border text-xs sm:text-sm font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                      active
                        ? 'bg-violet-600 border-violet-500 text-white'
                        : 'bg-[#060609] border-white/10 text-zinc-300 hover:text-white hover:bg-zinc-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
              <label htmlFor="campaign-status-scope" className="sr-only">
                Filter status campaign
              </label>
              <select
                id="campaign-status-scope"
                value={statusScope}
                onChange={(e) => setStatusScope(e.target.value as StatusScope)}
                className="min-h-[44px] h-11 rounded-xl border border-white/15 bg-[#060609] px-3 text-xs sm:text-sm font-medium text-zinc-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                <option value="all">Status: Semua Aktif</option>
                <option value="green">Skor Hijau 70+ ({boardStats.greenCount})</option>
                <option value="active">Belum Digarap</option>
                <option value="working">Sedang Digarap</option>
                <option value="completed">Selesai</option>
                <option value="archived">Arsip ({boardStats.archivedCount})</option>
              </select>

              <label htmlFor="campaign-sort-select" className="sr-only">
                Urutkan campaign
              </label>
              <select
                id="campaign-sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="min-h-[44px] h-11 rounded-xl border border-white/15 bg-[#060609] px-3 text-xs sm:text-sm font-medium text-zinc-100 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                <option value="score">Urut: Skor Cuan</option>
                <option value="cpm">Urut: CPM Tertinggi</option>
                <option value="competitors">Urut: Pesaing Tersepi</option>
                <option value="deadline">Urut: Deadline Terdekat</option>
              </select>

              <div className="relative w-full sm:w-52">
                <Search
                  aria-hidden="true"
                  className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                />
                <Input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari judul, kreator..."
                  aria-label="Cari campaign"
                  className="min-h-[44px] h-11 pl-9 pr-3 rounded-xl bg-[#060609] border-white/15 text-zinc-100 placeholder-zinc-400 text-sm"
                />
              </div>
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
              </div>
            ))}
          </div>
        ) : listError ? (
          <div role="alert" className="rounded-2xl border border-rose-500/40 bg-rose-950/40 p-6 space-y-3">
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
              <h3 className="font-headline text-lg sm:text-xl font-bold text-zinc-100">
                Papan campaign masih kosong
              </h3>
              <p className="mx-auto mt-2 max-w-md text-sm text-zinc-300">
                Tarik campaign dari {selectedSyncPlatformInfo.label}, atau tempel brief Discord secara manual. Skor cuan dihitung otomatis.
              </p>
              <div className="mt-6 flex flex-col sm:flex-row justify-center gap-2">
                <Button
                  type="button"
                  onClick={() => void runSyncForPlatform(syncPlatform, syncUrlOverride.trim() || undefined)}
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
                  setFocusTab('all');
                  setStatusScope('all');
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
            {topPick && (
              <CampaignCard
                campaign={topPick}
                featured
                index={0}
                nowMs={nowMs}
                isSelectedForWork={activeCampaignId === topPick.id}
                isBusy={busyCardId === topPick.id}
                isEnrichingDiscord={enrichingCardId === topPick.id}
                onSelectCampaign={onSelectCampaign}
                onEdit={handleEditIntoForm}
                onEnrichBrief={handleOpenEnrichDrawer}
                onQuickDiscordFetch={(c) => void handleQuickDiscordFetch(c)}
                onQuickStatusChange={(c, next) => void handleQuickStatusChange(c, next)}
                onOpenSubmissions={setSubmissionsCampaign}
                onDelete={(c) => void handleDelete(c)}
              />
            )}
            {otherCampaigns.length > 0 && (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
                {otherCampaigns.map((c, i) => (
                  <CampaignCard
                    key={c.id}
                    campaign={c}
                    featured={false}
                    index={i + 1}
                    nowMs={nowMs}
                    isSelectedForWork={activeCampaignId === c.id}
                    isBusy={busyCardId === c.id}
                    isEnrichingDiscord={enrichingCardId === c.id}
                    onSelectCampaign={onSelectCampaign}
                    onEdit={handleEditIntoForm}
                    onEnrichBrief={handleOpenEnrichDrawer}
                    onQuickDiscordFetch={(item) => void handleQuickDiscordFetch(item)}
                    onQuickStatusChange={(item, next) => void handleQuickStatusChange(item, next)}
                    onOpenSubmissions={setSubmissionsCampaign}
                    onDelete={(item) => void handleDelete(item)}
                  />
                ))}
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

      <CampaignFormDrawer
        isOpen={isFormOpen}
        config={config}
        form={form}
        setForm={setForm}
        enrichTarget={enrichTarget}
        discordChannelUrl={discordChannelUrl}
        onChangeDiscordChannelUrl={setDiscordChannelUrl}
        rawBrief={rawBrief}
        onChangeRawBrief={setRawBrief}
        screenshotDataUrl={screenshotDataUrl}
        screenshotName={screenshotName}
        onClearScreenshot={() => {
          setScreenshotDataUrl(null);
          setScreenshotName('');
        }}
        onReadImageFile={readImageFileToDataUrl}
        onExtractWithAi={() => void handleExtractWithAi()}
        onEnrichWithBrief={() => void handleEnrichWithBrief()}
        onEnrichWithDiscordUrl={() => void handleEnrichWithDiscordUrl()}
        onSaveCampaign={(e) => void handleSaveCampaign(e)}
        onResetForm={resetForm}
        onClose={() => setIsFormOpen(false)}
        onOpenSettings={onOpenSettings}
        isParsing={isParsing}
        isEnriching={isEnriching}
        isSaving={isSaving}
        livePreview={livePreview}
      />

      <CampaignSubmissionsDrawer
        campaign={submissionsCampaign}
        onClose={() => setSubmissionsCampaign(null)}
        onCampaignUpdated={handleCampaignUpdated}
      />
    </section>
  );
};
