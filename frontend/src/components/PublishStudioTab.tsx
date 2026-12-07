import { useState, useEffect, useCallback, useMemo, useRef, type FC, type ChangeEvent, type KeyboardEvent } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Hash,
  Music,
  QrCode,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  Video,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  AuditCheckStatus,
  AuditReadiness,
  BgmTrack,
  Campaign,
  ClipAuditResult,
  EditableClip,
  PublishPlatform,
  PublishTikTokDraftResponse,
  PublishYouTubeResponse,
  QrTransferResponse,
  SocialAccount,
  YouTubePrivacyStatus,
} from '../types';
import {
  auditClip,
  createCampaignSubmission,
  createQrTransfer,
  deleteBgmTrack,
  fetchBgmTracks,
  fetchCampaigns,
  fetchPublishDraft,
  fetchSocialAccounts,
  mixClipBgm,
  publishTikTokDraft,
  publishYouTubeShort,
  savePublishDraft,
  uploadBgmTrack,
} from '../lib/api';

const TIKTOK_FOLD_LIMIT = 125;
const TIKTOK_MAX_LIMIT = 2200;

const LABEL = 'font-mono text-[11px] font-bold uppercase tracking-[0.08em] text-slate-400';
const PANEL = 'rounded-xl border border-white/10 bg-[#12121A] p-3.5';
const FIELD =
  'w-full min-h-[44px] rounded-xl border border-white/10 bg-[#060609] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-400 focus:border-violet-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400';
const SECONDARY_BTN =
  'inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 disabled:cursor-not-allowed disabled:opacity-50';

function normalizeHashtag(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, '').replace(/[^#0-9A-Za-z_]/g, '');
  if (!cleaned || cleaned === '#') return '';
  return cleaned.startsWith('#') ? cleaned : `#${cleaned}`;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function readinessBadgeStyle(readiness: AuditReadiness): { box: string; label: string } {
  if (readiness === 'ready') {
    return {
      box: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
      label: 'SIAP UPLOAD',
    };
  }
  if (readiness === 'needs_fix') {
    return {
      box: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
      label: 'PERLU CEK',
    };
  }
  return {
    box: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
    label: 'BLOKIR BRIEF',
  };
}

function checkStatusMeta(status: AuditCheckStatus): { text: string; pill: string } {
  if (status === 'pass') return { text: 'LOLOS', pill: 'text-emerald-300' };
  if (status === 'warn') return { text: 'CEK', pill: 'text-amber-300' };
  return { text: 'GAGAL', pill: 'text-rose-300' };
}

export interface PublishStudioTabProps {
  clip: EditableClip;
  clipTitle: string;
  activeCampaign?: Campaign | null;
  onVideoUrlUpdated?: (newWebUrl: string, sizeBytes?: number) => void;
}

export const PublishStudioTab: FC<PublishStudioTabProps> = ({
  clip,
  clipTitle,
  activeCampaign = null,
  onVideoUrlUpdated,
}) => {
  const [platform, setPlatform] = useState<PublishPlatform>('tiktok');
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>(activeCampaign?.id || '');
  const [caption, setCaption] = useState<string>('');
  const [hashtags, setHashtags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState<string>('');

  const [audit, setAudit] = useState<ClipAuditResult | null>(null);
  const [runAiAudit, setRunAiAudit] = useState<boolean>(true);
  const [isAuditing, setIsAuditing] = useState<boolean>(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const [bgmTracks, setBgmTracks] = useState<BgmTrack[]>([]);
  const [loadingBgm, setLoadingBgm] = useState<boolean>(false);
  const [bgmError, setBgmError] = useState<string | null>(null);
  const [selectedBgm, setSelectedBgm] = useState<string>('');
  const [appliedBgm, setAppliedBgm] = useState<string | null>(null);
  const [bgmVolume, setBgmVolume] = useState<number>(0.15);
  const [isUploadingBgm, setIsUploadingBgm] = useState<boolean>(false);
  const [isMixingBgm, setIsMixingBgm] = useState<boolean>(false);

  const [loadingDraft, setLoadingDraft] = useState<boolean>(true);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [isSavingDraft, setIsSavingDraft] = useState<boolean>(false);
  const [copiedPack, setCopiedPack] = useState<boolean>(false);

  const [tiktokAccounts, setTiktokAccounts] = useState<SocialAccount[]>([]);
  const [youtubeAccounts, setYoutubeAccounts] = useState<SocialAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [youtubePrivacy, setYoutubePrivacy] = useState<YouTubePrivacyStatus>('private');
  const [isPublishingTikTok, setIsPublishingTikTok] = useState<boolean>(false);
  const [isPublishingYouTube, setIsPublishingYouTube] = useState<boolean>(false);
  const [publishResult, setPublishResult] = useState<PublishTikTokDraftResponse | null>(null);
  const [youtubeResult, setYoutubeResult] = useState<PublishYouTubeResponse | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);
  const [lastRemotePublishId, setLastRemotePublishId] = useState<string | null>(null);

  const [qrUseTunnel, setQrUseTunnel] = useState<boolean>(true);
  const [isCreatingQr, setIsCreatingQr] = useState<boolean>(false);
  const [qrTransfer, setQrTransfer] = useState<QrTransferResponse | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [copiedQrUrl, setCopiedQrUrl] = useState<boolean>(false);

  const [submittedPostUrl, setSubmittedPostUrl] = useState<string>('');
  const [isLoggingSubmission, setIsLoggingSubmission] = useState<boolean>(false);
  const [loggedSubmissionOk, setLoggedSubmissionOk] = useState<boolean>(false);

  const bgmFileInputRef = useRef<HTMLInputElement | null>(null);

  const activeCampaignId = activeCampaign?.id || '';

  const activeCampaignObj = useMemo<Campaign | null>(() => {
    if (!selectedCampaignId) return null;
    const fromList = campaigns.find((c) => c.id === selectedCampaignId);
    if (fromList) return fromList;
    if (activeCampaign && activeCampaign.id === selectedCampaignId) return activeCampaign;
    return null;
  }, [campaigns, selectedCampaignId, activeCampaign]);

  const [reloadToken, setReloadToken] = useState<number>(0);
  const dataKey = `${clip.session_folder}:${clip.clip_index}:${platform}:${activeCampaignId}:${reloadToken}`;
  const [prevDataKey, setPrevDataKey] = useState<string>(dataKey);
  if (prevDataKey !== dataKey) {
    setPrevDataKey(dataKey);
    setLoadingDraft(true);
    setDraftError(null);
    setLoadingBgm(true);
    setBgmError(null);
  }

  const loadInitialData = useCallback(() => {
    setReloadToken((n) => n + 1);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchPublishDraft(clip.session_folder, clip.clip_index, platform),
      fetchCampaigns().catch(() => ({ campaigns: [] as Campaign[], total: 0 })),
      fetchBgmTracks().catch((err: unknown) => {
        if (active) setBgmError(err instanceof Error ? err.message : 'Gagal memuat BGM lokal.');
        return { tracks: [] as BgmTrack[], total: 0 };
      }),
      fetchSocialAccounts().catch(() => ({ accounts: [] as SocialAccount[], total: 0 })),
    ])
      .then(([draftRes, campRes, bgmRes, socialRes]) => {
        if (!active) return;
        setCampaigns(campRes.campaigns);
        setBgmTracks(bgmRes.tracks);
        const ttList = socialRes.accounts.filter((a) => a.platform === 'tiktok');
        const ytList = socialRes.accounts.filter((a) => a.platform === 'youtube');
        setTiktokAccounts(ttList);
        setYoutubeAccounts(ytList);

        const d = draftRes.draft;
        const resolvedCampId = d.campaign_id || draftRes.campaign?.id || activeCampaignId;
        setSelectedCampaignId(resolvedCampId);
        setCaption(d.caption || '');
        setHashtags(Array.isArray(d.hashtags) ? d.hashtags : []);
        setSelectedBgm(d.bgm_filename || '');
        setAppliedBgm(d.bgm_filename || null);
        setBgmVolume(typeof d.bgm_volume === 'number' && Number.isFinite(d.bgm_volume) ? d.bgm_volume : 0.15);
        setLastRemotePublishId(d.remote_publish_id || null);

        const activePlatformAccs = platform === 'youtube' ? ytList : ttList;
        const defaultAcc = activePlatformAccs.find((a) => a.is_default) || activePlatformAccs[0];
        const matchedSavedAcc = d.account_id && activePlatformAccs.some((a) => a.id === d.account_id) ? d.account_id : '';
        setSelectedAccountId(matchedSavedAcc || defaultAcc?.id || '');

        if (d.audit_result && typeof d.audit_result.readiness === 'string' && Array.isArray(d.audit_result.checks)) {
          setAudit(d.audit_result as ClipAuditResult);
        } else {
          setAudit(null);
        }
      })
      .catch((err: unknown) => {
        if (active) setDraftError(err instanceof Error ? err.message : 'Gagal memuat data publish klip.');
      })
      .finally(() => {
        if (active) {
          setLoadingDraft(false);
          setLoadingBgm(false);
        }
      });

    return () => {
      active = false;
    };
  }, [clip.session_folder, clip.clip_index, platform, activeCampaignId, reloadToken]);

  const requiredHashtags = useMemo<string[]>(() => {
    return activeCampaignObj?.required_hashtags || [];
  }, [activeCampaignObj]);

  const missingRequiredHashtags = useMemo<string[]>(() => {
    if (requiredHashtags.length === 0) return [];
    const present = new Set<string>();
    for (const tag of hashtags) {
      present.add(tag.toLowerCase());
    }
    for (const match of caption.matchAll(/#[0-9A-Za-z_]+/g)) {
      present.add(match[0].toLowerCase());
    }
    return requiredHashtags.filter((tag) => !present.has(tag.toLowerCase()));
  }, [requiredHashtags, hashtags, caption]);

  const publishPackText = useMemo<string>(() => {
    const cleanCaption = caption.trim();
    const captionTagSet = new Set(Array.from(cleanCaption.matchAll(/#[0-9A-Za-z_]+/g), (m) => m[0].toLowerCase()));
    const extraTags = hashtags.filter((t) => !captionTagSet.has(t.toLowerCase()));
    if (!cleanCaption) return extraTags.join(' ');
    if (extraTags.length === 0) return cleanCaption;
    return `${cleanCaption}\n\n${extraTags.join(' ')}`;
  }, [caption, hashtags]);

  const totalCharCount = publishPackText.length;

  const handleRunAudit = async () => {
    setIsAuditing(true);
    setAuditError(null);
    try {
      const res = await auditClip({
        session_folder: clip.session_folder,
        clip_index: clip.clip_index,
        campaign_id: selectedCampaignId || null,
        platform,
        caption,
        hashtags,
        title: clipTitle,
        run_ai: runAiAudit,
        save_draft: true,
      });
      setAudit(res.audit);
      if (res.campaign_id && !selectedCampaignId) {
        setSelectedCampaignId(res.campaign_id);
      }
      if (res.audit.ai_error) {
        toast.warning(`Audit teknis selesai. Audit AI dilewati: ${res.audit.ai_error}`);
      } else {
        toast.success(`Audit selesai (Skor ${res.audit.score}/100).`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menjalankan audit klip.';
      setAuditError(msg);
      toast.error(msg);
    } finally {
      setIsAuditing(false);
    }
  };

  const handleInjectRequiredHashtags = () => {
    if (missingRequiredHashtags.length === 0) return;
    setHashtags((prev) => {
      const seen = new Set(prev.map((t) => t.toLowerCase()));
      const merged = [...prev];
      for (const req of missingRequiredHashtags) {
        const clean = normalizeHashtag(req);
        if (clean && !seen.has(clean.toLowerCase())) {
          seen.add(clean.toLowerCase());
          merged.push(clean);
        }
      }
      return merged;
    });
    toast.success(`${missingRequiredHashtags.length} hashtag wajib ditambahkan.`);
  };

  const handleAddHashtag = () => {
    const parts = tagInput.split(/[\s,]+/).map(normalizeHashtag).filter(Boolean);
    if (parts.length === 0) return;
    setHashtags((prev) => {
      const seen = new Set(prev.map((t) => t.toLowerCase()));
      const next = [...prev];
      for (const tag of parts) {
        if (!seen.has(tag.toLowerCase())) {
          seen.add(tag.toLowerCase());
          next.push(tag);
        }
      }
      return next;
    });
    setTagInput('');
  };

  const handleTagKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      handleAddHashtag();
    }
  };

  const handleRemoveHashtag = (target: string) => {
    setHashtags((prev) => prev.filter((t) => t.toLowerCase() !== target.toLowerCase()));
  };

  const handleBgmUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsUploadingBgm(true);
    setBgmError(null);
    try {
      const uploaded = await uploadBgmTrack(file);
      setBgmTracks((prev) => [...prev, uploaded].sort((a, b) => a.name.localeCompare(b.name)));
      setSelectedBgm(uploaded.filename);
      toast.success(`BGM "${uploaded.name}" tersimpan.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengunggah BGM.';
      setBgmError(msg);
      toast.error(msg);
    } finally {
      setIsUploadingBgm(false);
    }
  };

  const handleDeleteBgm = async (filename: string) => {
    try {
      await deleteBgmTrack(filename);
      setBgmTracks((prev) => prev.filter((t) => t.filename !== filename));
      if (selectedBgm === filename) setSelectedBgm('');
      if (appliedBgm === filename) setAppliedBgm(null);
      toast.success('File BGM lokal dihapus.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menghapus BGM.');
    }
  };

  const handleMixBgm = async (bgmFilename: string | null) => {
    setIsMixingBgm(true);
    setBgmError(null);
    try {
      const res = await mixClipBgm({
        session_folder: clip.session_folder,
        clip_index: clip.clip_index,
        bgm_filename: bgmFilename,
        bgm_volume: bgmVolume,
        platform,
      });
      setAppliedBgm(res.bgm_filename);
      onVideoUrlUpdated?.(res.web_url, res.size_bytes);
      toast.success(
        res.bgm_filename
          ? `BGM dicampur ke video (${Math.round(res.bgm_volume * 100)}%, tanpa re-encode video).`
          : 'BGM dilepas dan audio asli klip dipulihkan.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mencampur BGM.';
      setBgmError(msg);
      toast.error(msg);
    } finally {
      setIsMixingBgm(false);
    }
  };

  const handleSaveDraft = async () => {
    setIsSavingDraft(true);
    try {
      await savePublishDraft(clip.session_folder, clip.clip_index, {
        campaign_id: selectedCampaignId || null,
        platform,
        caption,
        hashtags,
        bgm_filename: appliedBgm,
        bgm_volume: bgmVolume,
        audit_result: audit || {},
      });
      toast.success('Draft publish tersimpan ke database lokal.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Gagal menyimpan draft.');
    } finally {
      setIsSavingDraft(false);
    }
  };

  const handleCopyPublishPack = async () => {
    if (!publishPackText) {
      toast.error('Isi caption atau hashtag dulu sebelum menyalin Publish Pack.');
      return;
    }
    try {
      await navigator.clipboard.writeText(publishPackText);
      setCopiedPack(true);
      toast.success('Publish Pack disalin. Siap tempel di TikTok atau Reels.');
      window.setTimeout(() => setCopiedPack(false), 2200);
    } catch {
      toast.error('Browser menolak akses clipboard. Salin teks secara manual.');
    }
  };

  const handlePublishTikTokDraft = async () => {
    setIsPublishingTikTok(true);
    setPublishError(null);
    setPublishResult(null);
    try {
      const res = await publishTikTokDraft({
        session_folder: clip.session_folder,
        clip_index: clip.clip_index,
        account_id: selectedAccountId || null,
        campaign_id: selectedCampaignId || null,
        caption,
        hashtags,
      });
      setPublishResult(res);
      setLastRemotePublishId(res.publish_id);
      toast.success('Klip terkirim ke TikTok Inbox/Draft.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengirim klip ke TikTok Draft.';
      setPublishError(msg);
      toast.error(msg);
    } finally {
      setIsPublishingTikTok(false);
    }
  };

  const handlePublishYouTubeShort = async () => {
    setIsPublishingYouTube(true);
    setPublishError(null);
    setYoutubeResult(null);
    try {
      const res = await publishYouTubeShort({
        session_folder: clip.session_folder,
        clip_index: clip.clip_index,
        account_id: selectedAccountId || null,
        campaign_id: selectedCampaignId || null,
        title: clipTitle,
        caption,
        hashtags,
        privacy_status: youtubePrivacy,
      });
      setYoutubeResult(res);
      setLastRemotePublishId(res.video_id);
      toast.success(res.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengunggah klip ke YouTube Shorts.';
      setPublishError(msg);
      toast.error(msg);
    } finally {
      setIsPublishingYouTube(false);
    }
  };

  const handleCreateQrTransfer = async (useTunnelOverride?: boolean) => {
    const useTunnel = typeof useTunnelOverride === 'boolean' ? useTunnelOverride : qrUseTunnel;
    if (typeof useTunnelOverride === 'boolean') {
      setQrUseTunnel(useTunnelOverride);
    }
    setIsCreatingQr(true);
    setQrError(null);
    try {
      const res = await createQrTransfer({
        session_folder: clip.session_folder,
        clip_index: clip.clip_index,
        caption,
        hashtags,
        title: clipTitle,
        use_tunnel: useTunnel,
      });
      setQrTransfer(res);
      toast.success(
        res.mode === 'tunnel'
          ? 'QR Transfer Tunnel HTTPS siap dipindai dari HP.'
          : 'QR Transfer LAN lokal siap dipindai dari WiFi yang sama.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membuat QR transfer.';
      setQrError(msg);
      toast.error(msg);
    } finally {
      setIsCreatingQr(false);
    }
  };

  const handleCopyQrUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedQrUrl(true);
      toast.success('Tautan transfer disalin.');
      window.setTimeout(() => setCopiedQrUrl(false), 2000);
    } catch {
      toast.error('Browser menolak akses clipboard. Salin tautan secara manual.');
    }
  };

  const selectedTrackObj = useMemo(
    () => bgmTracks.find((t) => t.filename === selectedBgm) || null,
    [bgmTracks, selectedBgm]
  );

  if (loadingDraft) {
    return (
      <div className={`${PANEL} flex items-center gap-2.5 text-xs text-slate-300`} role="status">
        <RefreshCw className="h-4 w-4 animate-spin text-violet-400" aria-hidden="true" />
        <span>Memuat draft publish dan pustaka BGM lokal...</span>
      </div>
    );
  }

  if (draftError) {
    return (
      <div className="space-y-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200" role="alert">
        <div className="flex items-start gap-2">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
          <p>{draftError}</p>
        </div>
        <button type="button" onClick={() => void loadInitialData()} className={SECONDARY_BTN}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          Muat ulang data publish
        </button>
      </div>
    );
  }

  const badge = audit ? readinessBadgeStyle(audit.readiness) : null;

  return (
    <div className="space-y-4">
      <section className={`${PANEL} space-y-3`} aria-label="Konteks campaign dan target platform">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <label htmlFor="publish-platform" className={LABEL}>
              Target platform
            </label>
            <select
              id="publish-platform"
              value={platform}
              onChange={(e) => setPlatform(e.target.value as PublishPlatform)}
              className={FIELD}
            >
              <option value="tiktok">TikTok</option>
              <option value="instagram">Instagram Reels</option>
              <option value="youtube">YouTube Shorts</option>
            </select>
          </div>
          <div className="min-w-0 space-y-1.5">
            <label htmlFor="publish-campaign" className={LABEL}>
              Brief campaign
            </label>
            <select
              id="publish-campaign"
              value={selectedCampaignId}
              onChange={(e) => setSelectedCampaignId(e.target.value)}
              className={FIELD}
            >
              <option value="">Tanpa campaign (bebas)</option>
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} ({c.profit_score}/100)
                </option>
              ))}
            </select>
          </div>
        </div>

        {activeCampaignObj && (
          <div className="space-y-1 rounded-lg border border-white/10 bg-[#060609] p-2.5 text-xs text-slate-300">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-white">{activeCampaignObj.title}</span>
              {(activeCampaignObj.min_duration_sec > 0 || activeCampaignObj.max_duration_sec > 0) && (
                <span className="font-mono text-[11px] text-cyan-300">
                  Durasi: {activeCampaignObj.min_duration_sec || 0}d - {activeCampaignObj.max_duration_sec || 'bebas'}d
                </span>
              )}
            </div>
            {activeCampaignObj.sound_note && (
              <p className="text-slate-400">Sound brief: {activeCampaignObj.sound_note}</p>
            )}
            {activeCampaignObj.forbidden_rules && (
              <p className="text-amber-300">Larangan: {activeCampaignObj.forbidden_rules}</p>
            )}
          </div>
        )}
      </section>

      <section className={`${PANEL} space-y-3`} aria-label="Audit pre-upload">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-violet-400" aria-hidden="true" />
            <span className={LABEL}>Audit Pre-Upload</span>
          </div>
          {audit && badge && (
            <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold ${badge.box}`}>
              <span>{badge.label}</span>
              <span>{audit.score}/100</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={runAiAudit}
              onChange={(e) => setRunAiAudit(e.target.checked)}
              className="h-4 w-4 accent-violet-500"
            />
            <span>Sertakan audit hook 3d dan saran caption AI</span>
          </label>
          <button
            type="button"
            onClick={() => void handleRunAudit()}
            disabled={isAuditing}
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white transition-colors hover:bg-violet-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isAuditing ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isAuditing ? 'Mengaudit...' : 'Jalankan Audit'}</span>
          </button>
        </div>

        {auditError && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200" role="alert">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            <span>{auditError}</span>
          </div>
        )}

        {!audit && !auditError && (
          <p className="rounded-lg border border-dashed border-white/10 bg-[#060609] p-3 text-xs text-slate-400">
            Belum ada hasil audit. Klik Jalankan Audit untuk cek dead air intro, durasi brief, faststart MP4, dan kekuatan hook 3 detik pertama.
          </p>
        )}

        {audit && (
          <div className="space-y-3">
            <ul className="space-y-1.5" aria-label="Checklist teknis dan brief">
              {audit.checks.map((item) => {
                const st = checkStatusMeta(item.status);
                return (
                  <li
                    key={item.id}
                    className="flex items-start gap-2 rounded-lg border border-white/10 bg-[#060609] px-2.5 py-2 text-xs"
                  >
                    {item.status === 'pass' ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                    ) : item.status === 'warn' ? (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-semibold text-slate-100">{item.label}</span>
                        <span className={`font-mono text-[10px] font-bold ${st.pill}`}>{st.text}</span>
                      </div>
                      <p className="mt-0.5 text-slate-400">{item.detail}</p>
                    </div>
                  </li>
                );
              })}
            </ul>

            <div className="space-y-1.5 rounded-lg border border-white/10 bg-[#060609] p-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-slate-200">Audit Hook 3 Detik Pertama</span>
                {audit.hook_audit.score !== null && (
                  <span className="font-mono text-[11px] font-bold text-cyan-300">
                    Skor {audit.hook_audit.score}/100 ({audit.hook_audit.verdict || 'dicek'})
                  </span>
                )}
              </div>
              {audit.hook_audit.first_3s_text && (
                <p className="rounded bg-white/5 px-2 py-1 font-mono text-[11px] text-slate-300">
                  &quot;{audit.hook_audit.first_3s_text}&quot;
                </p>
              )}
              <p className="text-slate-300">{audit.hook_audit.feedback}</p>
              {audit.brief_audit.notes.length > 0 && (
                <ul className="list-disc space-y-0.5 pl-4 text-amber-300">
                  {audit.brief_audit.notes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              )}
              {audit.ai_error && (
                <p className="text-amber-300">Catatan AI: {audit.ai_error}</p>
              )}
            </div>

            {audit.caption_suggestions.length > 0 && (
              <div className="space-y-1.5">
                <span className={LABEL}>Saran Caption AI (klik untuk pakai)</span>
                <div className="space-y-1.5">
                  {audit.caption_suggestions.map((suggestion, idx) => (
                    <button
                      key={`${idx}-${suggestion.slice(0, 16)}`}
                      type="button"
                      onClick={() => {
                        setCaption(suggestion);
                        toast.success(`Saran caption #${idx + 1} dipasang.`);
                      }}
                      className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#060609] px-3 py-2 text-left text-xs text-slate-200 transition-colors hover:border-violet-400/60 hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                    >
                      <span className="min-w-0 flex-1 leading-relaxed">{suggestion}</span>
                      <span className="shrink-0 font-mono text-[10px] font-bold text-violet-300">PAKAI</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      <section className={`${PANEL} space-y-3`} aria-label="Editor caption dan hashtag">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="publish-caption" className={LABEL}>
            Caption
          </label>
          <span
            className={`font-mono text-[11px] ${
              totalCharCount > TIKTOK_MAX_LIMIT
                ? 'font-bold text-rose-400'
                : caption.length > TIKTOK_FOLD_LIMIT
                ? 'text-amber-300'
                : 'text-slate-400'
            }`}
          >
            {caption.length}/{TIKTOK_FOLD_LIMIT} lipatan | total {totalCharCount}/{TIKTOK_MAX_LIMIT}
          </span>
        </div>

        <textarea
          id="publish-caption"
          rows={3}
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          placeholder="Tulis hook caption pendek di 125 karakter pertama..."
          className={`${FIELD} min-h-[88px] resize-y leading-relaxed`}
        />

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="publish-hashtag-input" className={LABEL}>
              Hashtag ({hashtags.length})
            </label>
            {missingRequiredHashtags.length > 0 && (
              <button
                type="button"
                onClick={handleInjectRequiredHashtags}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
              >
                <Hash className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sisipkan {missingRequiredHashtags.length} Hashtag Wajib</span>
              </button>
            )}
          </div>

          <div className="flex gap-2">
            <input
              id="publish-hashtag-input"
              type="text"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={handleTagKeyDown}
              placeholder="Tambah hashtag (contoh: #podcast #fyp)"
              className={`${FIELD} min-w-0 flex-1`}
            />
            <button type="button" onClick={handleAddHashtag} className={`${SECONDARY_BTN} shrink-0`}>
              Tambah
            </button>
          </div>

          {hashtags.length === 0 ? (
            <p className="text-xs text-slate-400">Belum ada hashtag. Tambahkan manual atau sisipkan dari campaign.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {hashtags.map((tag) => {
                const isReq = requiredHashtags.some((r) => r.toLowerCase() === tag.toLowerCase());
                return (
                  <span
                    key={tag}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs ${
                      isReq
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                        : 'border-white/10 bg-[#060609] text-slate-200'
                    }`}
                  >
                    <span>{tag}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveHashtag(tag)}
                      aria-label={`Hapus hashtag ${tag}`}
                      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-slate-400 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <section className={`${PANEL} space-y-3`} aria-label="Mixer BGM lokal">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Music className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            <span className={LABEL}>BGM Lokal (FFmpeg copy)</span>
          </div>
          <div>
            <input
              ref={bgmFileInputRef}
              type="file"
              accept=".mp3,.wav,.m4a,.aac,.ogg,.flac"
              onChange={(e) => void handleBgmUpload(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => bgmFileInputRef.current?.click()}
              disabled={isUploadingBgm}
              className={SECONDARY_BTN}
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{isUploadingBgm ? 'Mengunggah...' : 'Unggah BGM'}</span>
            </button>
          </div>
        </div>

        {bgmError && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200" role="alert">
            {bgmError}
          </div>
        )}

        {loadingBgm ? (
          <p className="text-xs text-slate-400">Memuat daftar file BGM lokal...</p>
        ) : bgmTracks.length === 0 ? (
          <p className="rounded-lg border border-dashed border-white/10 bg-[#060609] p-3 text-xs text-slate-400">
            Belum ada file BGM lokal di folder backend. Unggah MP3 atau WAV untuk mencampur musik latar tanpa merender ulang video.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="flex gap-2">
              <div className="min-w-0 flex-1 space-y-1">
                <label htmlFor="publish-bgm-select" className="sr-only">
                  Pilih lagu BGM lokal
                </label>
                <select
                  id="publish-bgm-select"
                  value={selectedBgm}
                  onChange={(e) => setSelectedBgm(e.target.value)}
                  className={FIELD}
                >
                  <option value="">Pilih BGM lokal...</option>
                  {bgmTracks.map((track) => (
                    <option key={track.filename} value={track.filename}>
                      {track.name} ({formatFileSize(track.size_bytes)})
                    </option>
                  ))}
                </select>
              </div>
              {selectedTrackObj && (
                <button
                  type="button"
                  onClick={() => void handleDeleteBgm(selectedTrackObj.filename)}
                  aria-label={`Hapus file BGM ${selectedTrackObj.name}`}
                  className="inline-flex h-[44px] w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-300 transition-colors hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {selectedTrackObj && (
              <audio controls preload="none" src={selectedTrackObj.url} className="h-10 w-full">
                Browser tidak mendukung preview audio.
              </audio>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="publish-bgm-vol" className="flex items-center gap-1.5 text-slate-300">
                  <Volume2 className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                  <span>Volume BGM</span>
                </label>
                <span className="font-mono text-xs font-bold text-cyan-300">{Math.round(bgmVolume * 100)}%</span>
              </div>
              <input
                id="publish-bgm-vol"
                type="range"
                min={0.01}
                max={0.6}
                step={0.01}
                value={bgmVolume}
                onChange={(e) => setBgmVolume(Number(e.target.value))}
                className="h-2 w-full cursor-pointer accent-violet-500"
              />
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleMixBgm(selectedBgm || null)}
                disabled={isMixingBgm || !selectedBgm}
                className="inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl bg-violet-600 px-3.5 text-xs font-bold text-white transition-colors hover:bg-violet-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Music className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isMixingBgm ? 'Mencampur BGM...' : 'Campur BGM ke Klip'}</span>
              </button>
              {appliedBgm && (
                <button
                  type="button"
                  onClick={() => void handleMixBgm(null)}
                  disabled={isMixingBgm}
                  className={SECONDARY_BTN}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Lepas BGM</span>
                </button>
              )}
            </div>

            {appliedBgm && (
              <p className="text-xs text-emerald-300">
                BGM aktif di file klip: <span className="font-mono">{appliedBgm}</span>
              </p>
            )}
          </div>
        )}
      </section>

      <section className={`${PANEL} space-y-4`} aria-label="Upload ke Sosmed dan Transfer ke HP">
        {platform === 'youtube' ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Video className="h-4 w-4 text-rose-400" aria-hidden="true" />
                <span className={LABEL}>Upload ke YouTube Shorts</span>
              </div>
              {lastRemotePublishId && (
                <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                  TERUNGGAH
                </span>
              )}
            </div>

            {youtubeAccounts.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/15 bg-[#060609] p-3 text-xs text-slate-300">
                Belum ada channel YouTube terhubung. Sambungkan di kanvas 04 Profil atau Pengaturan &gt; Akun Medsos.
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label htmlFor="publish-yt-account" className="text-[11px] font-semibold text-slate-300 block">
                      Channel YouTube Tujuan
                    </label>
                    <select
                      id="publish-yt-account"
                      value={selectedAccountId}
                      onChange={(e) => setSelectedAccountId(e.target.value)}
                      className={FIELD}
                    >
                      {youtubeAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.label} ({acc.username}){acc.is_default ? ' [Default]' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="publish-yt-privacy" className="text-[11px] font-semibold text-slate-300 block">
                      Privasi Video
                    </label>
                    <select
                      id="publish-yt-privacy"
                      value={youtubePrivacy}
                      onChange={(e) => setYoutubePrivacy(e.target.value as YouTubePrivacyStatus)}
                      className={FIELD}
                    >
                      <option value="private">Private (Aman untuk review)</option>
                      <option value="unlisted">Unlisted (Via link)</option>
                      <option value="public">Public (Langsung tayang)</option>
                    </select>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handlePublishYouTubeShort()}
                  disabled={isPublishingYouTube}
                  className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 text-xs font-bold text-white transition-colors hover:bg-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Video className="h-4 w-4" aria-hidden="true" />
                  <span>{isPublishingYouTube ? 'Mengunggah ke YouTube Shorts...' : 'Upload ke YouTube Shorts'}</span>
                </button>

                {publishError && (
                  <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200" role="alert">
                    <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                    <span>{publishError}</span>
                  </div>
                )}

                {youtubeResult && (
                  <div className="space-y-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-100" role="status">
                    <p className="font-semibold text-emerald-300">{youtubeResult.message}</p>
                    <a
                      href={youtubeResult.watch_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 font-mono text-[11px] text-cyan-300 hover:underline break-all"
                    >
                      <span>{youtubeResult.watch_url}</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </a>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Send className="h-4 w-4 text-violet-400" aria-hidden="true" />
              <span className={LABEL}>Kirim ke TikTok Inbox / Draft</span>
            </div>
            {lastRemotePublishId && (
              <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                TERKIRIM
              </span>
            )}
          </div>

          {tiktokAccounts.length === 0 ? (
            <div className="rounded-lg border border-dashed border-white/15 bg-[#060609] p-3 text-xs text-slate-300">
              Belum ada akun TikTok terhubung. Buka kanvas 04 Profil atau Pengaturan &gt; Akun Medsos untuk menyambungkan akun TikTok Sandbox atau Creator.
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="space-y-1">
                <label htmlFor="publish-tiktok-account" className="text-[11px] font-semibold text-slate-300 block">
                  Akun TikTok Tujuan
                </label>
                <select
                  id="publish-tiktok-account"
                  value={selectedAccountId}
                  onChange={(e) => setSelectedAccountId(e.target.value)}
                  className={FIELD}
                >
                  {tiktokAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.label} (@{acc.username.replace(/^@/, '')}){acc.is_default ? ' [Default]' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => void handlePublishTikTokDraft()}
                disabled={isPublishingTikTok}
                className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-violet-600 px-4 text-xs font-bold text-white transition-colors hover:bg-violet-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{isPublishingTikTok ? 'Mengunggah ke TikTok Inbox...' : 'Kirim ke TikTok Draft'}</span>
              </button>

              {publishError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200" role="alert">
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
                  <span>{publishError}</span>
                </div>
              )}

              {publishResult && (
                <div className="space-y-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-100" role="status">
                  <p className="font-semibold text-emerald-300">{publishResult.message}</p>
                  <p className="font-mono text-[11px] text-emerald-200 break-all">
                    ID: {publishResult.publish_id} | {publishResult.total_chunks} chunk ({formatFileSize(publishResult.uploaded_bytes)})
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
        )}

        <div className="space-y-3 border-t border-white/10 pt-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <QrCode className="h-4 w-4 text-cyan-400" aria-hidden="true" />
              <span className={LABEL}>QR Transfer ke HP (Reels & Fallback)</span>
            </div>
            <div role="group" aria-label="Mode QR transfer" className="inline-flex rounded-lg border border-white/10 bg-[#060609] p-0.5">
              <button
                type="button"
                aria-pressed={qrUseTunnel}
                onClick={() => setQrUseTunnel(true)}
                className={`min-h-[44px] rounded-md px-3 text-[11px] font-semibold cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                  qrUseTunnel ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Tunnel HTTPS
              </button>
              <button
                type="button"
                aria-pressed={!qrUseTunnel}
                onClick={() => setQrUseTunnel(false)}
                className={`min-h-[44px] rounded-md px-3 text-[11px] font-semibold cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                  !qrUseTunnel ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                LAN WiFi
              </button>
            </div>
          </div>

          <p className="text-xs text-slate-400">
            Scan QR dari kamera HP untuk mengunduh MP4 klip dan menyalin caption plus hashtag sekali ketuk ke Instagram Reels atau TikTok.
          </p>

          <button
            type="button"
            onClick={() => void handleCreateQrTransfer()}
            disabled={isCreatingQr}
            className={`${SECONDARY_BTN} w-full`}
          >
            {qrUseTunnel ? <Globe className="h-4 w-4 text-cyan-400" aria-hidden="true" /> : <Smartphone className="h-4 w-4 text-cyan-400" aria-hidden="true" />}
            <span>{isCreatingQr ? 'Menyiapkan QR Transfer...' : 'Buat QR Transfer ke HP'}</span>
          </button>

          {qrError && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200" role="alert">
              <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
              <span>{qrError}</span>
            </div>
          )}

          {qrTransfer && (
            <div className="rounded-xl border border-white/10 bg-[#060609] p-3.5 space-y-3">
              <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
                <div className="shrink-0 rounded-xl bg-white p-2.5">
                  <img
                    src={qrTransfer.qr_data_uri}
                    alt="QR Code transfer klip ke ponsel"
                    width={160}
                    height={160}
                    className="h-40 w-40 block"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-cyan-200">
                      {qrTransfer.mode === 'tunnel' ? 'TUNNEL HTTPS' : 'LAN LOKAL'}
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      Berlaku {Math.round(qrTransfer.ttl_seconds / 60)} menit
                    </span>
                  </div>
                  <p className="font-mono text-[11px] text-slate-200 break-all">{qrTransfer.share_url}</p>
                  <button
                    type="button"
                    onClick={() => void handleCopyQrUrl(qrTransfer.share_url)}
                    className={SECONDARY_BTN}
                  >
                    {copiedQrUrl ? <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                    <span>{copiedQrUrl ? 'Tautan Disalin' : 'Salin Tautan'}</span>
                  </button>
                </div>
              </div>

              {qrTransfer.lan_warning && (
                <div className="flex flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                  <p>{qrTransfer.lan_warning}</p>
                  <button
                    type="button"
                    onClick={() => void handleCreateQrTransfer(true)}
                    disabled={isCreatingQr}
                    className="inline-flex min-h-[44px] w-fit cursor-pointer items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/20 px-3 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                  >
                    <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Beralih ke Tunnel HTTPS</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {selectedCampaignId && (
        <section className={`${PANEL} space-y-2.5`} aria-label="Catat link postingan ke campaign">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <span className={LABEL}>Catat Link Post ke Campaign</span>
            </div>
            {loggedSubmissionOk && (
              <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                TERCATAT
              </span>
            )}
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              aria-label="URL postingan TikTok, Reels, atau Shorts"
              value={submittedPostUrl}
              onChange={(e) => {
                setSubmittedPostUrl(e.target.value);
                setLoggedSubmissionOk(false);
              }}
              placeholder="Tempel link video yang sudah diposting (opsional)..."
              className={`${FIELD} min-w-0 flex-1`}
            />
            <button
              type="button"
              disabled={isLoggingSubmission}
              onClick={async () => {
                setIsLoggingSubmission(true);
                try {
                  const trimmedUrl = submittedPostUrl.trim();
                  const normalizedUrl =
                    trimmedUrl && !/^https?:\/\//i.test(trimmedUrl) && /^[a-z0-9.-]+\.[a-z]{2,}\//i.test(trimmedUrl)
                      ? `https://${trimmedUrl}`
                      : trimmedUrl;
                  await createCampaignSubmission(selectedCampaignId, {
                    platform,
                    post_url: normalizedUrl,
                    clip_title: clipTitle,
                    views_count: 0,
                    payout_status: 'pending',
                  });
                  setLoggedSubmissionOk(true);
                  setSubmittedPostUrl('');
                  toast.success('Postingan dicatat ke Log Klip campaign.');
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : 'Gagal mencatat ke campaign.');
                } finally {
                  setIsLoggingSubmission(false);
                }
              }}
              className={`${SECONDARY_BTN} shrink-0`}
            >
              <BarChart3 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              <span>{isLoggingSubmission ? 'Mencatat...' : 'Catat ke Campaign'}</span>
            </button>
          </div>
        </section>
      )}

      <section className="flex flex-wrap gap-2" aria-label="Aksi draft dan salin publish pack">
        <button
          type="button"
          onClick={() => void handleSaveDraft()}
          disabled={isSavingDraft}
          className={`${SECONDARY_BTN} flex-1`}
        >
          <Save className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isSavingDraft ? 'Menyimpan...' : 'Simpan Draft'}</span>
        </button>
        <button
          type="button"
          onClick={() => void handleCopyPublishPack()}
          className={`${SECONDARY_BTN} flex-1`}
        >
          {copiedPack ? <Check className="h-4 w-4 text-emerald-400" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
          <span>{copiedPack ? 'Tersalin' : 'Salin Publish Pack'}</span>
        </button>
      </section>
    </div>
  );
};
