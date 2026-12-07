import { useCallback, useEffect, useMemo, useRef, useState, type FC } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Film,
  Globe,
  KeyRound,
  Link2,
  QrCode,
  Radio,
  RefreshCw,
  Save,
  Send,
  Settings,
  Smartphone,
  Target,
  Trash2,
  Upload,
  UserCheck,
  Video,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  AppConfig,
  Campaign,
  HistorySession,
  HistoryShort,
  PublishDraft,
  PublishPlatform,
  QrTransferResponse,
  SocialAccount,
  SocialTokenStatus,
  TunnelStatus,
  YouTubePrivacyStatus,
} from '../types';
import {
  createQrTransfer,
  deleteSocialAccount,
  fetchCampaigns,
  fetchConfig,
  fetchHistory,
  fetchPublishRecords,
  fetchSocialAccounts,
  fetchSocialOAuthStatus,
  fetchTunnelStatus,
  formatIdr,
  formatPlatformLabel,
  publishTikTokDraft,
  publishYouTubeShort,
  refreshSocialAccountToken,
  startTikTokOAuth,
  startTunnel,
  startYouTubeOAuth,
  stopTunnel,
  syncSocialAccountProfile,
  updateConfig,
  updateSocialAccount,
} from '../lib/api';
import { extractNichesFromAccounts, matchCampaignNiches } from './campaigns/campaignUtils';
import { Button } from './ui/button';

export interface ProfileHubViewProps {
  config: AppConfig | null;
  onConfigUpdated: (config: AppConfig) => void;
  onUseCampaign: (campaign: Campaign) => void;
  onOpenCampaignHub: () => void;
  onOpenClipInStudio: (clip: HistoryShort, sessionClips: HistoryShort[]) => void;
  onOpenSettings: () => void;
}

const PANEL = 'rounded-2xl border border-white/10 bg-[#12121A] p-4 sm:p-5';
const WELL = 'rounded-xl border border-white/10 bg-[#060609] p-3.5';
const LABEL = 'font-mono text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400';
const FIELD =
  'w-full min-h-[44px] rounded-xl border border-white/15 bg-[#060609] px-3 py-2 text-xs sm:text-sm text-white placeholder:text-slate-400 focus:border-violet-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400';
const SECONDARY_BTN =
  'inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-3.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-50';

function tokenBadge(status: SocialTokenStatus): { label: string; cls: string } {
  if (status === 'valid') {
    return { label: 'Token Aktif', cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300' };
  }
  if (status === 'expiring') {
    return { label: 'Segera Habis', cls: 'border-amber-500/40 bg-amber-500/15 text-amber-200' };
  }
  return { label: 'Perlu Refresh', cls: 'border-rose-500/40 bg-rose-500/15 text-rose-200' };
}

function formatCompactCount(val?: number): string {
  const num = Number(val || 0);
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return String(num);
}

function formatSyncTime(iso?: string | null): string {
  if (!iso) return 'Belum disinkronkan';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return 'Tersinkron';
  return new Date(parsed).toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function normalizeHashtagList(raw: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of raw.split(/[\s,]+/)) {
    const clean = part.trim().replace(/[^#0-9A-Za-z_]/g, '');
    if (!clean || clean === '#') continue;
    const tag = clean.startsWith('#') ? clean : `#${clean}`;
    if (!seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      out.push(tag);
    }
  }
  return out;
}

interface ClipEntry {
  key: string;
  sessionFolder: string;
  sessionTitle: string;
  clipIndex: number;
  clip: HistoryShort;
  sessionClips: HistoryShort[];
}

export const ProfileHubView: FC<ProfileHubViewProps> = ({
  config,
  onConfigUpdated,
  onUseCampaign,
  onOpenCampaignHub,
  onOpenClipInStudio,
  onOpenSettings,
}) => {
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [tunnel, setTunnel] = useState<TunnelStatus | null>(null);
  const [isTogglingTunnel, setIsTogglingTunnel] = useState(false);

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loadingCampaigns, setLoadingCampaigns] = useState(true);
  const [campaignsError, setCampaignsError] = useState<string | null>(null);

  const [sessions, setSessions] = useState<HistorySession[]>([]);
  const [publishRecords, setPublishRecords] = useState<PublishDraft[]>([]);
  const [loadingClips, setLoadingClips] = useState(true);
  const [clipsError, setClipsError] = useState<string | null>(null);

  // Connect OAuth form
  const [newLabel, setNewLabel] = useState('');
  const [newNiche, setNewNiche] = useState('');
  const [connectingPlatform, setConnectingPlatform] = useState<'tiktok' | 'youtube' | null>(null);
  const [pendingAuth, setPendingAuth] = useState<{
    platform: 'tiktok' | 'youtube';
    state: string;
    authUrl: string;
    redirectUri: string;
  } | null>(null);
  const [showCredsPanel, setShowCredsPanel] = useState(false);
  const credsSectionRef = useRef<HTMLDivElement | null>(null);

  // Per-account edit state
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editNiche, setEditNiche] = useState('');
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);

  // Developer credentials form
  const [tiktokKey, setTiktokKey] = useState('');
  const [tiktokSecret, setTiktokSecret] = useState('');
  const [tiktokRedirect, setTiktokRedirect] = useState(config?.tiktok_redirect_uri || '');
  const [youtubeClientId, setYoutubeClientId] = useState('');
  const [youtubeClientSecret, setYoutubeClientSecret] = useState('');
  const [youtubeRedirect, setYoutubeRedirect] = useState(config?.youtube_redirect_uri || '');
  const [isSavingCreds, setIsSavingCreds] = useState(false);
  const [copiedUrlKey, setCopiedUrlKey] = useState<string | null>(null);

  // Quick publish state
  const [selectedClipKey, setSelectedClipKey] = useState<string>('');
  const [publishPlatform, setPublishPlatform] = useState<PublishPlatform>('youtube');
  const [publishAccountId, setPublishAccountId] = useState<string>('');
  const [publishCampaignId, setPublishCampaignId] = useState<string>('');
  const [publishTitleOverride, setPublishTitleOverride] = useState<string | null>(null);
  const [publishCaption, setPublishCaption] = useState('');
  const [publishHashtagsText, setPublishHashtagsText] = useState('');
  const [youtubePrivacy, setYoutubePrivacy] = useState<YouTubePrivacyStatus>('private');
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishSuccessMsg, setPublishSuccessMsg] = useState<string | null>(null);
  const [publishWatchUrl, setPublishWatchUrl] = useState<string | null>(null);
  const [qrResult, setQrResult] = useState<QrTransferResponse | null>(null);
  const [qrUseTunnel, setQrUseTunnel] = useState(true);

  const applyHubSnapshot = useCallback(
    (
      [accRes, tunRes, campRes, histRes, recRes]: [
        PromiseSettledResult<Awaited<ReturnType<typeof fetchSocialAccounts>>>,
        PromiseSettledResult<Awaited<ReturnType<typeof fetchTunnelStatus>>>,
        PromiseSettledResult<Awaited<ReturnType<typeof fetchCampaigns>>>,
        PromiseSettledResult<Awaited<ReturnType<typeof fetchHistory>>>,
        PromiseSettledResult<Awaited<ReturnType<typeof fetchPublishRecords>>>,
      ]
    ) => {
      if (accRes.status === 'fulfilled') {
        setAccounts(accRes.value.accounts);
      } else {
        setAccountsError(accRes.reason instanceof Error ? accRes.reason.message : 'Gagal memuat akun sosmed.');
      }
      setLoadingAccounts(false);

      if (tunRes.status === 'fulfilled') {
        setTunnel(tunRes.value);
      }

      if (campRes.status === 'fulfilled') {
        setCampaigns(campRes.value.campaigns);
      } else {
        setCampaignsError(campRes.reason instanceof Error ? campRes.reason.message : 'Gagal memuat daftar campaign.');
      }
      setLoadingCampaigns(false);

      if (histRes.status === 'fulfilled') {
        setSessions(histRes.value.sessions || []);
      } else {
        setClipsError(histRes.reason instanceof Error ? histRes.reason.message : 'Gagal memuat riwayat klip.');
      }

      if (recRes.status === 'fulfilled') {
        setPublishRecords(recRes.value.records || []);
      }
      setLoadingClips(false);
    },
    []
  );

  const loadAll = useCallback(async () => {
    setLoadingAccounts(true);
    setLoadingCampaigns(true);
    setLoadingClips(true);
    setAccountsError(null);
    setCampaignsError(null);
    setClipsError(null);

    const settled = await Promise.allSettled([
      fetchSocialAccounts(),
      fetchTunnelStatus(),
      fetchCampaigns(),
      fetchHistory(),
      fetchPublishRecords(),
    ]);
    applyHubSnapshot(settled);
  }, [applyHubSnapshot]);

  useEffect(() => {
    let active = true;
    void Promise.allSettled([
      fetchSocialAccounts(),
      fetchTunnelStatus(),
      fetchCampaigns(),
      fetchHistory(),
      fetchPublishRecords(),
    ]).then((settled) => {
      if (active) applyHubSnapshot(settled);
    });
    return () => {
      active = false;
    };
  }, [applyHubSnapshot]);

  useEffect(() => {
    const handleOAuthMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; success?: boolean; message?: string } | null;
      if (!data || (data.type !== 'tiktok-oauth-result' && data.type !== 'youtube-oauth-result')) return;
      if (data.success) {
        toast.success(data.message || 'Akun berhasil terhubung.');
        setPendingAuth(null);
        setNewLabel('');
        setNewNiche('');
        void loadAll();
      } else {
        setPendingAuth(null);
        toast.error(data.message || 'Otorisasi OAuth gagal.');
      }
    };
    window.addEventListener('message', handleOAuthMessage);
    return () => window.removeEventListener('message', handleOAuthMessage);
  }, [loadAll]);

  // Fallback polling when COOP headers sever window.opener postMessage on Google/TikTok OAuth.
  useEffect(() => {
    if (!pendingAuth?.state) return;
    let active = true;
    const stateToken = pendingAuth.state;
    const timer = window.setInterval(() => {
      void fetchSocialOAuthStatus(stateToken)
        .then((res) => {
          if (!active) return;
          if (res.status === 'completed') {
            setPendingAuth(null);
            setNewLabel('');
            setNewNiche('');
            const label = res.account?.label || res.account?.username || 'Akun sosmed';
            toast.success(`${label} berhasil terhubung.`);
            void loadAll();
          } else if (res.status === 'failed' || res.status === 'expired') {
            setPendingAuth(null);
            toast.error(res.error || 'Otorisasi OAuth gagal atau kadaluarsa.');
          }
        })
        .catch(() => {});
    }, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [pendingAuth?.state, loadAll]);

  const activeNiches = useMemo(() => extractNichesFromAccounts(accounts), [accounts]);

  const matchedCampaigns = useMemo(() => {
    const eligible = campaigns.filter((c) => c.status === 'active' || c.status === 'working');
    if (activeNiches.length === 0) {
      return eligible
        .slice()
        .sort((a, b) => b.profit_score - a.profit_score)
        .slice(0, 6)
        .map((c) => ({ campaign: c, matched: [] as string[] }));
    }

    const withMatches = eligible
      .map((c) => ({ campaign: c, matched: matchCampaignNiches(c, activeNiches) }))
      .sort((a, b) => {
        if (b.matched.length !== a.matched.length) return b.matched.length - a.matched.length;
        return b.campaign.profit_score - a.campaign.profit_score;
      });
    return withMatches.slice(0, 6);
  }, [campaigns, activeNiches]);

  const clipEntries = useMemo<ClipEntry[]>(() => {
    const list: ClipEntry[] = [];
    for (const sess of sessions) {
      if (!sess.folder_name || !Array.isArray(sess.shorts)) continue;
      for (let i = 0; i < sess.shorts.length; i++) {
        const s = sess.shorts[i];
        const idx = typeof s.clip_index === 'number' && s.clip_index >= 1 ? s.clip_index : i + 1;
        list.push({
          key: `${sess.folder_name}::${idx}`,
          sessionFolder: sess.folder_name,
          sessionTitle: sess.title || sess.folder_name,
          clipIndex: idx,
          clip: { ...s, folder_name: sess.folder_name, clip_index: idx },
          sessionClips: sess.shorts,
        });
      }
    }
    return list.slice(0, 24);
  }, [sessions]);

  const selectedClipEntry = useMemo(
    () => clipEntries.find((c) => c.key === selectedClipKey) || clipEntries[0] || null,
    [clipEntries, selectedClipKey]
  );

  const publishTitle = useMemo(() => {
    if (publishTitleOverride !== null) return publishTitleOverride;
    if (!selectedClipEntry) return '';
    return selectedClipEntry.clip.title || selectedClipEntry.sessionTitle || `Klip #${selectedClipEntry.clipIndex}`;
  }, [publishTitleOverride, selectedClipEntry]);

  const platformAccounts = useMemo(() => {
    if (publishPlatform === 'instagram') return [];
    return accounts.filter((a) => a.platform === publishPlatform);
  }, [accounts, publishPlatform]);

  const resolvedPublishAccountId = useMemo(() => {
    if (publishPlatform === 'instagram') return '';
    if (platformAccounts.some((a) => a.id === publishAccountId)) return publishAccountId;
    const def = platformAccounts.find((a) => a.is_default) || platformAccounts[0];
    return def?.id || '';
  }, [publishPlatform, platformAccounts, publishAccountId]);

  const recordsByClip = useMemo(() => {
    const map = new Map<string, PublishDraft[]>();
    for (const rec of publishRecords) {
      const k = `${rec.session_folder}::${rec.clip_index}`;
      const existing = map.get(k) || [];
      existing.push(rec);
      map.set(k, existing);
    }
    return map;
  }, [publishRecords]);

  const defaultYoutubeCallbackUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'http://127.0.0.1:5001/api/social/youtube/callback';
    const host = window.location.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return 'http://127.0.0.1:5001/api/social/youtube/callback';
    }
    return `${window.location.origin}/api/social/youtube/callback`;
  }, []);

  const openCredentialsSetup = () => {
    setShowCredsPanel(true);
    window.setTimeout(() => {
      credsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);
  };

  const handleCopyText = async (key: string, text: string, successLabel: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedUrlKey(key);
      toast.success(successLabel);
      window.setTimeout(() => setCopiedUrlKey((cur) => (cur === key ? null : cur)), 2000);
    } catch {
      toast.error('Browser menolak akses clipboard. Salin teks secara manual.');
    }
  };

  const handleConnect = async (platform: 'tiktok' | 'youtube') => {
    const hasCreds = platform === 'tiktok' ? Boolean(config?.has_tiktok_credentials) : Boolean(config?.has_youtube_credentials);
    if (!hasCreds) {
      openCredentialsSetup();
      toast.info(
        platform === 'tiktok'
          ? 'Isi Client Key & Client Secret TikTok di panel Kredensial OAuth dulu.'
          : 'Isi Google OAuth Client ID & Client Secret di panel Kredensial OAuth dulu.'
      );
      return;
    }

    setConnectingPlatform(platform);
    try {
      const res =
        platform === 'tiktok'
          ? await startTikTokOAuth({ label: newLabel.trim(), niche: newNiche.trim(), auto_tunnel: true })
          : await startYouTubeOAuth({ label: newLabel.trim(), niche: newNiche.trim() });

      setPendingAuth({
        platform,
        state: res.state,
        authUrl: res.auth_url,
        redirectUri: res.redirect_uri,
      });
      const popup = window.open(res.auth_url, `${platform}_oauth`, 'width=560,height=720,noopener=no');
      if (!popup) {
        toast.info('Popup diblokir browser. Klik tombol Buka Halaman Otorisasi di bawah.');
      } else {
        toast.info(`Selesaikan login ${platform === 'tiktok' ? 'TikTok' : 'Google / YouTube'} di jendela baru.`);
      }
      if (platform === 'tiktok') {
        const latestTunnel = await fetchTunnelStatus().catch(() => null);
        if (latestTunnel) setTunnel(latestTunnel);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Gagal memulai koneksi ${platform}.`);
    } finally {
      setConnectingPlatform(null);
    }
  };

  const handleSyncAccount = async (account: SocialAccount) => {
    setBusyAccountId(account.id);
    try {
      const res = await syncSocialAccountProfile(account.id);
      setAccounts((prev) => prev.map((a) => (a.id === res.account.id ? res.account : a)));
      toast.success(`Profil ${res.account.label} disinkronkan.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyinkronkan profil.');
    } finally {
      setBusyAccountId(null);
    }
  };

  const handleRefreshToken = async (account: SocialAccount) => {
    setBusyAccountId(account.id);
    try {
      const res = await refreshSocialAccountToken(account.id);
      setAccounts((prev) => prev.map((a) => (a.id === res.account.id ? res.account : a)));
      toast.success(`Token ${res.account.label} diperbarui.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal refresh token.');
    } finally {
      setBusyAccountId(null);
    }
  };

  const handleSetDefault = async (account: SocialAccount) => {
    setBusyAccountId(account.id);
    try {
      await updateSocialAccount(account.id, { is_default: true });
      const refreshed = await fetchSocialAccounts();
      setAccounts(refreshed.accounts);
      toast.success(`${account.label} dijadikan default ${account.platform}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengubah default akun.');
    } finally {
      setBusyAccountId(null);
    }
  };

  const handleSaveAccountMeta = async (accountId: string) => {
    setBusyAccountId(accountId);
    try {
      const res = await updateSocialAccount(accountId, {
        label: editLabel.trim(),
        niche: editNiche.trim(),
      });
      setAccounts((prev) => prev.map((a) => (a.id === res.account.id ? res.account : a)));
      setEditingAccountId(null);
      toast.success('Label & niche akun disimpan.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan profil akun.');
    } finally {
      setBusyAccountId(null);
    }
  };

  const handleDeleteAccount = async (account: SocialAccount) => {
    if (!window.confirm(`Putuskan akun ${account.label} (@${account.username.replace(/^@/, '')})?`)) return;
    setBusyAccountId(account.id);
    try {
      await deleteSocialAccount(account.id);
      setAccounts((prev) => prev.filter((a) => a.id !== account.id));
      toast.success(`Akun ${account.label} diputuskan.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memutus akun.');
    } finally {
      setBusyAccountId(null);
    }
  };

  const handleSaveCredentials = async () => {
    setIsSavingCreds(true);
    try {
      const payload: Record<string, string> = {
        TIKTOK_REDIRECT_URI: tiktokRedirect.trim(),
        YOUTUBE_REDIRECT_URI: youtubeRedirect.trim(),
      };
      if (tiktokKey.trim()) payload.TIKTOK_CLIENT_KEY = tiktokKey.trim();
      if (tiktokSecret.trim()) payload.TIKTOK_CLIENT_SECRET = tiktokSecret.trim();
      if (youtubeClientId.trim()) payload.YOUTUBE_CLIENT_ID = youtubeClientId.trim();
      if (youtubeClientSecret.trim()) payload.YOUTUBE_CLIENT_SECRET = youtubeClientSecret.trim();

      await updateConfig(payload);
      const updated = await fetchConfig();
      onConfigUpdated(updated);
      setTiktokKey('');
      setTiktokSecret('');
      setYoutubeClientId('');
      setYoutubeClientSecret('');
      toast.success('Kredensial OAuth tersimpan.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan kredensial OAuth.');
    } finally {
      setIsSavingCreds(false);
    }
  };

  const handleToggleTunnel = async () => {
    setIsTogglingTunnel(true);
    try {
      const next = tunnel?.running ? await stopTunnel() : await startTunnel();
      setTunnel(next);
      toast.success(next.running ? 'Tunnel HTTPS aktif.' : 'Tunnel HTTPS dimatikan.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal mengubah status tunnel.');
    } finally {
      setIsTogglingTunnel(false);
    }
  };

  const handleApplyCampaignTags = (campaignId: string) => {
    setPublishCampaignId(campaignId);
    const camp = campaigns.find((c) => c.id === campaignId);
    if (camp && camp.required_hashtags.length > 0) {
      const merged = normalizeHashtagList(`${publishHashtagsText} ${camp.required_hashtags.join(' ')}`);
      setPublishHashtagsText(merged.map((t) => t).join(' '));
      toast.success(`Hashtag wajib campaign "${camp.title}" disisipkan.`);
    }
  };

  const handleQuickPublish = async () => {
    if (!selectedClipEntry) return;
    const tags = normalizeHashtagList(publishHashtagsText);
    setIsPublishing(true);
    setPublishSuccessMsg(null);
    setPublishWatchUrl(null);
    setQrResult(null);

    try {
      if (publishPlatform === 'instagram') {
        const qr = await createQrTransfer({
          session_folder: selectedClipEntry.sessionFolder,
          clip_index: selectedClipEntry.clipIndex,
          title: publishTitle.trim(),
          caption: publishCaption.trim(),
          hashtags: tags,
          use_tunnel: qrUseTunnel,
        });
        setQrResult(qr);
        toast.success('QR Transfer ke HP siap dipindai untuk upload IG Reels.');
      } else if (publishPlatform === 'youtube') {
        const res = await publishYouTubeShort({
          session_folder: selectedClipEntry.sessionFolder,
          clip_index: selectedClipEntry.clipIndex,
          account_id: resolvedPublishAccountId || null,
          campaign_id: publishCampaignId || null,
          title: publishTitle.trim(),
          caption: publishCaption.trim(),
          hashtags: tags,
          privacy_status: youtubePrivacy,
        });
        setPublishSuccessMsg(res.message);
        setPublishWatchUrl(res.watch_url);
        toast.success(res.message);
      } else {
        const res = await publishTikTokDraft({
          session_folder: selectedClipEntry.sessionFolder,
          clip_index: selectedClipEntry.clipIndex,
          account_id: resolvedPublishAccountId || null,
          campaign_id: publishCampaignId || null,
          caption: publishCaption.trim(),
          hashtags: tags,
        });
        setPublishSuccessMsg(res.message);
        toast.success(res.message);
      }

      const recRes = await fetchPublishRecords().catch(() => null);
      if (recRes) setPublishRecords(recRes.records || []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal memproses upload klip.');
    } finally {
      setIsPublishing(false);
    }
  };

  const tunnelCallbackUrl = tunnel?.public_url ? `${tunnel.public_url}/api/social/tiktok/callback` : '';

  return (
    <section aria-labelledby="profile-hub-heading" className="w-full max-w-7xl mx-auto space-y-5 pb-20 sm:pb-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 id="profile-hub-heading" className="font-headline text-xl sm:text-2xl font-extrabold text-white">
            Profil &amp; Koneksi Sosmed
          </h1>
          <p className="text-xs sm:text-sm text-slate-300">
            Hubungkan TikTok dan YouTube Shorts, sinkronkan niche profil untuk mencocokkan campaign, lalu kirim klip langsung dari satu kanvas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void loadAll()} className={SECONDARY_BTN}>
            <RefreshCw className={`h-3.5 w-3.5 ${loadingAccounts ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Muat Ulang</span>
          </button>
          <button type="button" onClick={onOpenSettings} className={SECONDARY_BTN}>
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Pengaturan Engine</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_1fr] gap-5 items-start">
        {/* Kolom Kiri: Akun Sosmed + Kredensial */}
        <div className="space-y-5 min-w-0">
          <section className={`${PANEL} space-y-4`} aria-label="Akun Media Sosial Terhubung">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-violet-400" aria-hidden="true" />
                <h2 className="text-sm font-bold text-white">Akun Sosmed Terhubung ({accounts.length})</h2>
              </div>
              {activeNiches.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeNiches.map((niche) => (
                    <span
                      key={niche}
                      className="rounded-md border border-cyan-500/35 bg-cyan-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-cyan-200"
                    >
                      #{niche}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {accountsError && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200" role="alert">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                <span>{accountsError}</span>
              </div>
            )}

            {loadingAccounts ? (
              <div className={`${WELL} flex items-center gap-2 text-xs text-slate-300`} role="status">
                <RefreshCw className="h-4 w-4 animate-spin text-violet-400" aria-hidden="true" />
                <span>Memuat akun media sosial...</span>
              </div>
            ) : accounts.length === 0 ? (
              <div className={`${WELL} border-dashed text-xs text-slate-300 space-y-1`}>
                <p className="font-semibold text-white">Belum ada akun TikTok atau YouTube yang tersambung.</p>
                <p className="text-slate-400">
                  Isi label &amp; niche di bawah lalu hubungkan akun untuk membuka sync profil, filter campaign otomatis, dan upload langsung.
                </p>
              </div>
            ) : (
              <ul className="space-y-3">
                {accounts.map((acc) => {
                  const badge = tokenBadge(acc.token_status);
                  const isBusy = busyAccountId === acc.id;
                  const isEditing = editingAccountId === acc.id;
                  const isYoutube = acc.platform === 'youtube';

                  return (
                    <li key={acc.id} className={`${WELL} space-y-3`}>
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {acc.avatar_url ? (
                            <img
                              src={acc.avatar_url}
                              alt={`Avatar ${acc.label}`}
                              width={40}
                              height={40}
                              className="h-10 w-10 rounded-full border border-white/15 object-cover shrink-0"
                            />
                          ) : (
                            <div
                              aria-hidden="true"
                              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/15 font-mono text-xs font-bold ${
                                isYoutube ? 'bg-rose-500/20 text-rose-200' : 'bg-cyan-500/20 text-cyan-200'
                              }`}
                            >
                              {isYoutube ? 'YT' : 'TT'}
                            </div>
                          )}

                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-white truncate">{acc.label}</span>
                              <span className="rounded border border-white/15 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase text-slate-200">
                                {isYoutube ? 'YouTube Shorts' : 'TikTok'}
                              </span>
                              {acc.is_default && (
                                <span className="rounded border border-violet-500/40 bg-violet-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-violet-200">
                                  DEFAULT
                                </span>
                              )}
                            </div>
                            <p className="font-mono text-xs text-slate-300 truncate">
                              @{acc.username.replace(/^@/, '')}
                            </p>
                          </div>
                        </div>

                        <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${badge.cls}`}>
                          {acc.token_status === 'valid' ? (
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          ) : (
                            <AlertCircle className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>{badge.label}</span>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300 font-mono">
                        <span>
                          {isYoutube ? 'Subscribers' : 'Followers'}:{' '}
                          <strong className="text-white">{formatCompactCount(acc.followers_count)}</strong>
                        </span>
                        <span>
                          Video: <strong className="text-white">{formatCompactCount(acc.video_count)}</strong>
                        </span>
                        <span className="text-slate-400">Sync: {formatSyncTime(acc.profile_synced_at)}</span>
                      </div>

                      {isEditing ? (
                        <div className="space-y-2.5 rounded-lg border border-white/10 bg-[#12121A] p-3">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div className="space-y-1">
                              <label htmlFor={`edit-label-${acc.id}`} className="text-[11px] font-semibold text-slate-300 block">
                                Label Akun
                              </label>
                              <input
                                id={`edit-label-${acc.id}`}
                                type="text"
                                value={editLabel}
                                onChange={(e) => setEditLabel(e.target.value)}
                                className={FIELD}
                              />
                            </div>
                            <div className="space-y-1">
                              <label htmlFor={`edit-niche-${acc.id}`} className="text-[11px] font-semibold text-slate-300 block">
                                Niche (pisah koma)
                              </label>
                              <input
                                id={`edit-niche-${acc.id}`}
                                type="text"
                                value={editNiche}
                                onChange={(e) => setEditNiche(e.target.value)}
                                placeholder="podcast, gaming, finance"
                                className={FIELD}
                              />
                            </div>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              onClick={() => void handleSaveAccountMeta(acc.id)}
                              disabled={isBusy}
                              className="min-h-[44px] bg-violet-600 hover:bg-violet-500 text-xs font-semibold cursor-pointer"
                            >
                              Simpan Profil
                            </Button>
                            <button
                              type="button"
                              onClick={() => setEditingAccountId(null)}
                              className={SECONDARY_BTN}
                            >
                              Batal
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-300">
                          Niche:{' '}
                          <span className="text-white font-medium">
                            {acc.niche ? acc.niche : 'Belum diisi (klik Edit Niche untuk match campaign)'}
                          </span>
                        </p>
                      )}

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void handleSyncAccount(acc)}
                          disabled={isBusy}
                          className={SECONDARY_BTN}
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${isBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                          <span>Sync Profil</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAccountId(acc.id);
                            setEditLabel(acc.label);
                            setEditNiche(acc.niche);
                          }}
                          disabled={isBusy}
                          className={SECONDARY_BTN}
                        >
                          <span>Edit Niche</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRefreshToken(acc)}
                          disabled={isBusy}
                          className={SECONDARY_BTN}
                        >
                          <span>Refresh Token</span>
                        </button>
                        {!acc.is_default && (
                          <button
                            type="button"
                            onClick={() => void handleSetDefault(acc)}
                            disabled={isBusy}
                            className={SECONDARY_BTN}
                          >
                            <span>Default</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteAccount(acc)}
                          disabled={isBusy}
                          className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Putuskan</span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {/* Hubungkan Akun Baru */}
            <div className="pt-4 border-t border-white/10 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className={LABEL}>Sambungkan Akun Baru (OAuth Resmi)</p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Beri label &amp; niche opsional, lalu pilih platform. Status otorisasi otomatis terdeteksi.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCredsPanel((prev) => !prev)}
                  className={SECONDARY_BTN}
                >
                  <KeyRound className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                  <span>{showCredsPanel ? 'Tutup API Key' : 'Atur Kredensial API'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="connect-acc-label" className="text-[11px] font-semibold text-slate-300 block">
                    Label Akun (Opsional)
                  </label>
                  <input
                    id="connect-acc-label"
                    type="text"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="Misal: Clipper Podcast ID"
                    className={FIELD}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="connect-acc-niche" className="text-[11px] font-semibold text-slate-300 block">
                    Niche Konten (Opsional)
                  </label>
                  <input
                    id="connect-acc-niche"
                    type="text"
                    value={newNiche}
                    onChange={(e) => setNewNiche(e.target.value)}
                    placeholder="podcast, gaming, finance"
                    className={FIELD}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* YouTube OAuth Card */}
                <div className={`${WELL} flex flex-col justify-between gap-3`}>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
                        <Video className="h-4 w-4 text-rose-400" aria-hidden="true" />
                        YouTube Shorts
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          config?.has_youtube_credentials
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                            : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                        }`}
                      >
                        {config?.has_youtube_credentials ? 'API SIAP' : 'PERLU API'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Langsung lewat localhost tanpa tunnel. Pastikan Redirect URI lokal terdaftar di Google Cloud Console.
                    </p>
                  </div>
                  <Button
                    type="button"
                    onClick={() => void handleConnect('youtube')}
                    disabled={connectingPlatform !== null}
                    className={`min-h-[44px] w-full text-xs font-bold cursor-pointer gap-2 ${
                      config?.has_youtube_credentials
                        ? 'bg-violet-600 hover:bg-violet-500 text-white'
                        : 'border border-amber-500/40 bg-amber-950/60 hover:bg-amber-900/70 text-amber-100'
                    }`}
                  >
                    <Video className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {connectingPlatform === 'youtube'
                        ? 'Menyiapkan Google...'
                        : config?.has_youtube_credentials
                          ? 'Login YouTube Shorts'
                          : 'Atur Kredensial Google'}
                    </span>
                  </Button>
                </div>

                {/* TikTok OAuth Card */}
                <div className={`${WELL} flex flex-col justify-between gap-3`}>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
                        <Link2 className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                        TikTok Draft
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          config?.has_tiktok_credentials
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                            : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                        }`}
                      >
                        {config?.has_tiktok_credentials ? 'API SIAP' : 'PERLU API'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Wajib callback HTTPS terdaftar di TikTok Developer Portal. Nyalakan Tunnel HTTPS jika belum punya domain tetap.
                    </p>
                  </div>
                  <Button
                    type="button"
                    onClick={() => void handleConnect('tiktok')}
                    disabled={connectingPlatform !== null}
                    className={`min-h-[44px] w-full text-xs font-bold cursor-pointer gap-2 ${
                      config?.has_tiktok_credentials
                        ? 'bg-violet-600 hover:bg-violet-500 text-white'
                        : 'border border-amber-500/40 bg-amber-950/60 hover:bg-amber-900/70 text-amber-100'
                    }`}
                  >
                    <Link2 className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {connectingPlatform === 'tiktok'
                        ? 'Menyiapkan TikTok...'
                        : config?.has_tiktok_credentials
                          ? 'Login TikTok OAuth'
                          : 'Atur Kredensial TikTok'}
                    </span>
                  </Button>
                </div>
              </div>

              {pendingAuth && (
                <div
                  role="status"
                  aria-live="polite"
                  className={`${WELL} border-cyan-500/50 space-y-2.5 text-xs`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <p className="font-semibold text-white">
                        Menunggu otorisasi {pendingAuth.platform === 'youtube' ? 'Google / YouTube' : 'TikTok'}...
                      </p>
                      <p className="text-slate-400">
                        Status dicek otomatis setiap 2 detik. Pastikan Redirect URI ini terdaftar persis di console developer:
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPendingAuth(null)}
                      aria-label="Batalkan status menunggu OAuth"
                      className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg hover:bg-white/10 text-slate-300 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <p className="rounded-lg bg-[#12121A] border border-white/10 px-2.5 py-2 font-mono text-[11px] text-cyan-300 break-all">
                    {pendingAuth.redirectUri}
                  </p>

                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={pendingAuth.authUrl}
                      target="_blank"
                      rel="noreferrer"
                      className={SECONDARY_BTN}
                    >
                      <span>Buka Halaman Otorisasi</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyText('pending-uri', pendingAuth.redirectUri, 'Redirect URI disalin.')
                      }
                      className={SECONDARY_BTN}
                    >
                      {copiedUrlKey === 'pending-uri' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>Salin Redirect URI</span>
                    </button>
                  </div>
                </div>
              )}

              <div className={`${WELL} flex items-start gap-2.5 text-xs text-slate-300`}>
                <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />
                <div>
                  <p className="font-semibold text-white">Instagram Reels via QR Transfer</p>
                  <p className="text-slate-400">
                    Meta Graph API butuh akun Business, Facebook Page, dan App Review. Gunakan QR Transfer ke HP di panel Quick Publish sebelah kanan.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Kredensial Developer & Cloudflared Tunnel */}
          <div ref={credsSectionRef} className={PANEL}>
            <button
              type="button"
              onClick={() => setShowCredsPanel((prev) => !prev)}
              aria-expanded={showCredsPanel}
              className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl text-left text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              <span className="inline-flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                Kredensial Developer OAuth &amp; Tunnel HTTPS
              </span>
              <span className="font-mono text-[11px] text-violet-300">
                {showCredsPanel ? 'Tutup' : 'Buka Pengaturan API'}
              </span>
            </button>

            {showCredsPanel && (
              <div className="mt-4 space-y-4 border-t border-white/10 pt-4">
                <div className={`${WELL} space-y-3`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white">1. YouTube Data API v3 (Google OAuth)</span>
                    <span
                      className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold ${
                        config?.has_youtube_credentials
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : 'border-white/15 bg-white/5 text-slate-300'
                      }`}
                    >
                      {config?.has_youtube_credentials ? 'TERPASANG' : 'BELUM DISETEL'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label htmlFor="yt-client-id" className="text-[11px] font-medium text-slate-300 block">
                        Google Client ID
                      </label>
                      <input
                        id="yt-client-id"
                        type="text"
                        value={youtubeClientId}
                        onChange={(e) => setYoutubeClientId(e.target.value)}
                        placeholder={config?.youtube_client_id_masked || 'xxxx.apps.googleusercontent.com'}
                        className={`${FIELD} font-mono`}
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="yt-client-secret" className="text-[11px] font-medium text-slate-300 block">
                        Google Client Secret
                      </label>
                      <input
                        id="yt-client-secret"
                        type="password"
                        value={youtubeClientSecret}
                        onChange={(e) => setYoutubeClientSecret(e.target.value)}
                        placeholder={config?.youtube_client_secret_masked || 'GOCSPX-...'}
                        className={`${FIELD} font-mono`}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="yt-redirect-uri" className="text-[11px] font-medium text-slate-300 block">
                      Redirect URI (Opsional, kosongkan untuk default lokal)
                    </label>
                    <input
                      id="yt-redirect-uri"
                      type="text"
                      value={youtubeRedirect}
                      onChange={(e) => setYoutubeRedirect(e.target.value)}
                      placeholder={defaultYoutubeCallbackUrl}
                      className={`${FIELD} font-mono`}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span className="font-mono break-all">Callback standar: {defaultYoutubeCallbackUrl}</span>
                    <button
                      type="button"
                      onClick={() => void handleCopyText('yt-cb', defaultYoutubeCallbackUrl, 'Callback URL YouTube disalin.')}
                      className={SECONDARY_BTN}
                    >
                      {copiedUrlKey === 'yt-cb' ? <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                      <span>Salin Callback</span>
                    </button>
                  </div>
                </div>

                <div className={`${WELL} space-y-3`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white">2. TikTok Developer App</span>
                    <span
                      className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold ${
                        config?.has_tiktok_credentials
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : 'border-white/15 bg-white/5 text-slate-300'
                      }`}
                    >
                      {config?.has_tiktok_credentials ? 'TERPASANG' : 'BELUM DISETEL'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label htmlFor="tt-client-key" className="text-[11px] font-medium text-slate-300 block">
                        TikTok Client Key
                      </label>
                      <input
                        id="tt-client-key"
                        type="text"
                        value={tiktokKey}
                        onChange={(e) => setTiktokKey(e.target.value)}
                        placeholder={config?.tiktok_client_key_masked || 'Client Key'}
                        className={`${FIELD} font-mono`}
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="tt-client-secret" className="text-[11px] font-medium text-slate-300 block">
                        TikTok Client Secret
                      </label>
                      <input
                        id="tt-client-secret"
                        type="password"
                        value={tiktokSecret}
                        onChange={(e) => setTiktokSecret(e.target.value)}
                        placeholder={config?.tiktok_client_secret_masked || 'Client Secret'}
                        className={`${FIELD} font-mono`}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="tt-redirect-uri" className="text-[11px] font-medium text-slate-300 block">
                      Redirect URI HTTPS (Kosongkan untuk pakai Tunnel di bawah)
                    </label>
                    <input
                      id="tt-redirect-uri"
                      type="text"
                      value={tiktokRedirect}
                      onChange={(e) => setTiktokRedirect(e.target.value)}
                      placeholder="https://domain-kamu.com/api/social/tiktok/callback"
                      className={`${FIELD} font-mono`}
                    />
                  </div>
                </div>

                <div className={`${WELL} space-y-2.5`}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 text-xs font-bold text-white">
                        <Globe className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                        <span>Cloudflare Tunnel HTTPS (TikTok OAuth &amp; QR HP)</span>
                      </div>
                      <p className="font-mono text-[11px] text-slate-400 break-all">
                        {tunnel?.running && tunnelCallbackUrl ? tunnelCallbackUrl : 'Tunnel nonaktif'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {tunnel?.running && tunnelCallbackUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyText('tt-tunnel-cb', tunnelCallbackUrl, 'Callback Tunnel TikTok disalin.')
                          }
                          className={SECONDARY_BTN}
                        >
                          {copiedUrlKey === 'tt-tunnel-cb' ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>Salin Callback</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleToggleTunnel()}
                        disabled={isTogglingTunnel || (tunnel !== null && !tunnel.binary_available)}
                        className={SECONDARY_BTN}
                      >
                        <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{isTogglingTunnel ? 'Memproses...' : tunnel?.running ? 'Matikan Tunnel' : 'Nyalakan Tunnel'}</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <Button
                    type="button"
                    onClick={() => void handleSaveCredentials()}
                    disabled={isSavingCreds}
                    className="min-h-[44px] bg-violet-600 hover:bg-violet-500 text-xs font-bold cursor-pointer gap-2"
                  >
                    <Save className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{isSavingCreds ? 'Menyimpan...' : 'Simpan Kredensial OAuth'}</span>
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Kolom Kanan: Campaign Niche Matcher + Quick Publish Hub */}
        <div className="space-y-5 min-w-0">
          <section className={`${PANEL} space-y-3.5`} aria-label="Rekomendasi Campaign Berdasarkan Profil">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Target className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                <h2 className="text-sm font-bold text-white">Campaign Cocok untuk Profilmu</h2>
              </div>
              <button type="button" onClick={onOpenCampaignHub} className={SECONDARY_BTN}>
                <span>Buka Campaign Hub</span>
              </button>
            </div>

            {campaignsError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200" role="alert">
                {campaignsError}
              </div>
            )}

            {loadingCampaigns ? (
              <div className={`${WELL} flex items-center gap-2 text-xs text-slate-300`} role="status">
                <RefreshCw className="h-4 w-4 animate-spin text-violet-400" aria-hidden="true" />
                <span>Mencocokkan campaign aktif...</span>
              </div>
            ) : matchedCampaigns.length === 0 ? (
              <div className={`${WELL} border-dashed text-xs text-slate-300 space-y-2`}>
                <p>Belum ada campaign aktif di lokal. Jalankan Sync di Campaign Hub (Motion Klip / TernakKlip / Discord) atau paste brief baru.</p>
                <button type="button" onClick={onOpenCampaignHub} className={SECONDARY_BTN}>
                  <span>Cari &amp; Sync Campaign</span>
                </button>
              </div>
            ) : (
              <ul className="space-y-2.5">
                {matchedCampaigns.map(({ campaign, matched }) => (
                  <li key={campaign.id} className={`${WELL} space-y-2`}>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-bold text-white truncate">{campaign.title}</p>
                        <p className="font-mono text-[11px] text-slate-400">
                          {formatPlatformLabel(campaign.platform)} · CPM {formatIdr(campaign.cpm_idr)} · Skor {campaign.profit_score}/100
                        </p>
                      </div>
                      <Button
                        type="button"
                        onClick={() => onUseCampaign(campaign)}
                        className="min-h-[44px] bg-violet-600 hover:bg-violet-500 text-xs font-semibold cursor-pointer shrink-0"
                      >
                        Kerjakan Campaign
                      </Button>
                    </div>
                    {matched.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {matched.map((m) => (
                          <span
                            key={m}
                            className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-200"
                          >
                            Cocok niche: {m}
                          </span>
                        ))}
                      </div>
                    ) : activeNiches.length > 0 ? (
                      <p className="text-[11px] text-slate-400">Top skor profitabilitas (belum ada kata kunci niche yang persis).</p>
                    ) : (
                      <p className="text-[11px] text-slate-400">Isi niche di kartu akun sebelah kiri untuk mengurutkan berdasarkan topik akunmu.</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={`${PANEL} space-y-3.5`} aria-label="Quick Publish dari Kanvas Profil">
            <div className="flex items-center gap-2">
              <Upload className="h-4 w-4 text-cyan-400" aria-hidden="true" />
              <h2 className="text-sm font-bold text-white">Quick Upload &amp; Status Klip</h2>
            </div>

            {clipsError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200" role="alert">
                {clipsError}
              </div>
            )}

            {loadingClips ? (
              <div className={`${WELL} flex items-center gap-2 text-xs text-slate-300`} role="status">
                <RefreshCw className="h-4 w-4 animate-spin text-violet-400" aria-hidden="true" />
                <span>Memuat klip siap upload...</span>
              </div>
            ) : clipEntries.length === 0 ? (
              <div className={`${WELL} border-dashed text-xs text-slate-300`}>
                Belum ada klip hasil render. Buat klip dulu di tab 02 Buat klip, lalu kembali ke sini untuk upload ke TikTok atau YouTube Shorts.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="quick-clip-select" className="text-[11px] font-semibold text-slate-300 block">
                    Pilih Klip Siap Upload
                  </label>
                  <select
                    id="quick-clip-select"
                    value={selectedClipEntry?.key || ''}
                    onChange={(e) => {
                      setSelectedClipKey(e.target.value);
                      setPublishTitleOverride(null);
                      setPublishSuccessMsg(null);
                      setPublishWatchUrl(null);
                      setQrResult(null);
                    }}
                    className={FIELD}
                  >
                    {clipEntries.map((entry) => (
                      <option key={entry.key} value={entry.key}>
                        {entry.clip.title || `Klip #${entry.clipIndex}`} ({entry.sessionTitle})
                      </option>
                    ))}
                  </select>
                </div>

                {selectedClipEntry && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(recordsByClip.get(selectedClipEntry.key) || []).map((rec) => (
                        <span
                          key={`${rec.platform}-${rec.id || rec.clip_index}`}
                          className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                            rec.publish_status === 'published'
                              ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                              : rec.publish_status === 'failed'
                              ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                              : 'border-white/15 bg-white/5 text-slate-300'
                          }`}
                        >
                          {rec.platform}: {rec.publish_status}
                        </span>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenClipInStudio(selectedClipEntry.clip, selectedClipEntry.sessionClips)}
                      className={SECONDARY_BTN}
                    >
                      <Film className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Buka di Studio</span>
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label htmlFor="quick-platform" className="text-[11px] font-semibold text-slate-300 block">
                      Target Upload
                    </label>
                    <select
                      id="quick-platform"
                      value={publishPlatform}
                      onChange={(e) => {
                        setPublishPlatform(e.target.value as PublishPlatform);
                        setPublishSuccessMsg(null);
                        setPublishWatchUrl(null);
                        setQrResult(null);
                      }}
                      className={FIELD}
                    >
                      <option value="youtube">YouTube Shorts (Direct API)</option>
                      <option value="tiktok">TikTok (Inbox / Draft)</option>
                      <option value="instagram">Instagram Reels (QR HP)</option>
                    </select>
                  </div>

                  {publishPlatform !== 'instagram' ? (
                    <div className="space-y-1">
                      <label htmlFor="quick-account" className="text-[11px] font-semibold text-slate-300 block">
                        Akun Tujuan
                      </label>
                      <select
                        id="quick-account"
                        value={resolvedPublishAccountId}
                        onChange={(e) => setPublishAccountId(e.target.value)}
                        className={FIELD}
                      >
                        {platformAccounts.length === 0 ? (
                          <option value="">Belum ada akun {publishPlatform} terhubung</option>
                        ) : (
                          platformAccounts.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.label} (@{a.username.replace(/^@/, '')})
                            </option>
                          ))
                        )}
                      </select>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <span id="quick-qr-mode-label" className="text-[11px] font-semibold text-slate-300 block">
                        Mode QR HP
                      </span>
                      <div
                        role="group"
                        aria-labelledby="quick-qr-mode-label"
                        className="grid grid-cols-2 gap-1 rounded-xl border border-white/15 bg-[#060609] p-1"
                      >
                        <button
                          type="button"
                          aria-pressed={qrUseTunnel}
                          onClick={() => setQrUseTunnel(true)}
                          className={`min-h-[44px] rounded-lg text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                            qrUseTunnel ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          Tunnel
                        </button>
                        <button
                          type="button"
                          aria-pressed={!qrUseTunnel}
                          onClick={() => setQrUseTunnel(false)}
                          className={`min-h-[44px] rounded-lg text-xs font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                            !qrUseTunnel ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          LAN WiFi
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label htmlFor="quick-campaign" className="text-[11px] font-semibold text-slate-300 block">
                      Tautkan Campaign (Opsional)
                    </label>
                    <select
                      id="quick-campaign"
                      value={publishCampaignId}
                      onChange={(e) => handleApplyCampaignTags(e.target.value)}
                      className={FIELD}
                    >
                      <option value="">Tanpa campaign</option>
                      {campaigns.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title}
                        </option>
                      ))}
                    </select>
                  </div>

                  {publishPlatform === 'youtube' && (
                    <div className="space-y-1">
                      <label htmlFor="quick-yt-privacy" className="text-[11px] font-semibold text-slate-300 block">
                        Privasi YouTube
                      </label>
                      <select
                        id="quick-yt-privacy"
                        value={youtubePrivacy}
                        onChange={(e) => setYoutubePrivacy(e.target.value as YouTubePrivacyStatus)}
                        className={FIELD}
                      >
                        <option value="private">Private (Aman untuk cek dulu)</option>
                        <option value="unlisted">Unlisted (Via link)</option>
                        <option value="public">Public (Langsung tayang)</option>
                      </select>
                    </div>
                  )}
                </div>

                {publishPlatform === 'youtube' && (
                  <div className="space-y-1">
                    <label htmlFor="quick-title" className="text-[11px] font-semibold text-slate-300 block">
                      Judul YouTube Shorts (otomatis ditambah #Shorts bila muat)
                    </label>
                    <input
                      id="quick-title"
                      type="text"
                      maxLength={100}
                      value={publishTitle}
                      onChange={(e) => setPublishTitleOverride(e.target.value)}
                      className={FIELD}
                    />
                  </div>
                )}

                <div className="space-y-1">
                  <label htmlFor="quick-caption" className="text-[11px] font-semibold text-slate-300 block">
                    Caption / Deskripsi
                  </label>
                  <textarea
                    id="quick-caption"
                    rows={2}
                    value={publishCaption}
                    onChange={(e) => setPublishCaption(e.target.value)}
                    placeholder="Tulis hook pendek untuk video..."
                    className={`${FIELD} min-h-[72px] resize-y`}
                  />
                </div>

                <div className="space-y-1">
                  <label htmlFor="quick-hashtags" className="text-[11px] font-semibold text-slate-300 block">
                    Hashtag (pisah spasi/koma)
                  </label>
                  <input
                    id="quick-hashtags"
                    type="text"
                    value={publishHashtagsText}
                    onChange={(e) => setPublishHashtagsText(e.target.value)}
                    placeholder="#shorts #podcast #fyp"
                    className={FIELD}
                  />
                </div>

                <Button
                  type="button"
                  onClick={() => void handleQuickPublish()}
                  disabled={
                    isPublishing ||
                    !selectedClipEntry ||
                    (publishPlatform !== 'instagram' && !resolvedPublishAccountId)
                  }
                  className="min-h-[44px] w-full bg-violet-600 hover:bg-violet-500 text-xs font-bold text-white cursor-pointer gap-2"
                >
                  {publishPlatform === 'instagram' ? (
                    <QrCode className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Send className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>
                    {isPublishing
                      ? 'Mengunggah...'
                      : publishPlatform === 'youtube'
                      ? 'Upload ke YouTube Shorts'
                      : publishPlatform === 'tiktok'
                      ? 'Kirim ke TikTok Draft'
                      : 'Buat QR Transfer IG Reels'}
                  </span>
                </Button>

                {publishSuccessMsg && (
                  <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-100 space-y-1.5" role="status">
                    <p className="font-semibold text-emerald-300">{publishSuccessMsg}</p>
                    {publishWatchUrl && (
                      <a
                        href={publishWatchUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 font-mono text-xs text-cyan-300 hover:underline"
                      >
                        <span>{publishWatchUrl}</span>
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                )}

                {qrResult && (
                  <div className={`${WELL} flex flex-col sm:flex-row items-center sm:items-start gap-3`}>
                    <div className="shrink-0 rounded-xl bg-white p-2">
                      <img
                        src={qrResult.qr_data_uri}
                        alt="QR Transfer Klip ke HP"
                        width={128}
                        height={128}
                        className="h-32 w-32 block"
                      />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5 text-xs">
                      <p className="font-semibold text-white">{qrResult.filename}</p>
                      <p className="font-mono text-[11px] text-cyan-300 break-all">{qrResult.share_url}</p>
                      {qrResult.lan_warning && <p className="text-amber-300">{qrResult.lan_warning}</p>}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </section>
  );
};
