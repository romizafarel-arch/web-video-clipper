import type { HybridMotionSpec, HybridThemeId } from '../remotion/types';
import type {
  AllModelsResponse,
  AppConfig,
  AuditClipPayload,
  AuditClipResponse,
  BgmTrack,
  Campaign,
  CampaignEnrichPayload,
  CampaignEnrichResponse,
  CampaignInput,
  CampaignParsePayload,
  CampaignParseResponse,
  CampaignPlatform,
  CampaignSubmission,
  CampaignSubmissionInput,
  CampaignSyncLoginResponse,
  CampaignSyncResult,
  CampaignSyncStatusResponse,
  OAuthPollStatusResponse,
  SyncPlatformId,
  GeneratePayload,
  JobState,
  HistoryResponse,
  ActiveJobResponse,
  MixBgmPayload,
  MixBgmResponse,
  ModelOption,
  ModelsResponse,
  ModelTestResponse,
  EditClipPayload,
  EditClipResponse,
  ClipTranscriptResponse,
  PublishDraft,
  PublishPlatform,
  PublishTikTokDraftPayload,
  PublishTikTokDraftResponse,
  PublishYouTubePayload,
  PublishYouTubeResponse,
  QrTransferPayload,
  QrTransferResponse,
  RenderSessionPayload,
  SessionAnalysis,
  SocialAccount,
  TikTokAuthStartResponse,
  TunnelStatus,
  YouTubeAuthStartResponse,
} from '../types';

export async function fetchConfig(): Promise<AppConfig> {
  const res = await fetch('/api/config');
  if (!res.ok) {
    throw new Error('Failed to load system config');
  }
  return res.json();
}

export async function updateConfig(payload: Record<string, unknown>): Promise<{ success: boolean; message?: string }> {
  const res = await fetch('/api/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Failed to update config');
  }
  return data;
}

async function postJob(path: string, payload: GeneratePayload): Promise<{ job_id: string; message?: string }> {
  let res: Response;

  if (payload.cookies_file) {
    const formData = new FormData();
    formData.append('cookies_file', payload.cookies_file);
    const { cookies_file: _cookies_file, ...rest } = payload;
    formData.append('data', JSON.stringify(rest));

    res = await fetch(path, {
      method: 'POST',
      body: formData,
    });
  } else {
    res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Failed to start generation job');
  }
  return data;
}

export function submitGenerate(payload: GeneratePayload) {
  return postJob('/api/generate', payload);
}

/** Download, transcribe and rank clips without rendering, so the user can review them first. */
export function submitAnalyze(payload: GeneratePayload) {
  return postJob('/api/analyze', payload);
}

export async function fetchSessionAnalysis(folderName: string): Promise<SessionAnalysis> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(folderName)}/analysis`);
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memuat hasil analisis sesi.');
  }
  return data;
}

export async function renderSession(
  folderName: string,
  payload: RenderSessionPayload
): Promise<{ job_id: string }> {
  const res = await fetch(`/api/sessions/${encodeURIComponent(folderName)}/render`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memulai render klip terpilih.');
  }
  return data;
}

export function getSessionSourceUrl(folderName: string): string {
  return `/api/session-source/${encodeURIComponent(folderName)}`;
}

export function getSessionZipDownloadUrl(folderName: string): string {
  return `/api/sessions/${encodeURIComponent(folderName)}/zip`;
}

export async function fetchJob(jobId: string): Promise<JobState | null> {
  const res = await fetch(`/api/jobs/${jobId}`);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Job fetch failed with status ${res.status}`);
  }
  return res.json();
}

export async function cancelJob(jobId: string): Promise<boolean> {
  const res = await fetch(`/api/jobs/${jobId}/cancel`, { method: 'POST' });
  return res.ok;
}

export async function fetchActiveJob(): Promise<ActiveJobResponse> {
  const res = await fetch('/api/jobs/active');
  if (!res.ok) {
    throw new Error(`Active job fetch failed with status ${res.status}`);
  }
  const data = await res.json();
  const isActive = Boolean(
    data.active === true ||
    (data.job_id && ['queued', 'running', 'canceling'].includes(data.status))
  );
  return {
    ...data,
    active: isActive,
  };
}

export async function fetchHistory(): Promise<HistoryResponse> {
  const res = await fetch('/api/history');
  if (!res.ok) {
    throw new Error(`History fetch failed with status ${res.status}`);
  }
  const data = await res.json();
  return {
    sessions: data.sessions || [],
    pending_reviews: data.pending_reviews || [],
    history: data.history || [],
    total_videos: data.total_videos ?? (data.history?.length || 0),
  };
}

export async function deleteHistorySession(folderName: string): Promise<{ success: boolean; message?: string }> {
  const res = await fetch(`/api/history/session/${encodeURIComponent(folderName)}`, {
    method: 'DELETE',
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Failed to delete session');
  }
  return data;
}

export async function openOutputFolder(folderName?: string): Promise<{ success: boolean }> {
  const res = await fetch('/api/open-folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ folder: folderName || '' }),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Failed to open folder');
  }
  return data;
}

export async function fetchModels(provider?: string, refresh: boolean = false): Promise<ModelOption[] | ModelsResponse> {
  const query = new URLSearchParams();
  if (provider) query.set('provider', provider);
  if (refresh) query.set('refresh', 'true');
  const res = await fetch(`/api/models?${query.toString()}`);
  if (!res.ok) {
    throw new Error('Failed to fetch models');
  }
  return res.json();
}

export async function fetchAllModels(refresh: boolean = false): Promise<AllModelsResponse> {
  const query = new URLSearchParams();
  if (refresh) query.set('refresh', 'true');
  const qs = query.toString();
  const res = await fetch(`/api/models${qs ? `?${qs}` : ''}`);
  if (!res.ok) {
    throw new Error('Failed to fetch models');
  }
  return res.json() as Promise<AllModelsResponse>;
}

export async function testModel(provider: string, model: string): Promise<ModelTestResponse> {
  const res = await fetch('/api/models/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider, model }),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Failed to test model');
  }
  return data;
}

export async function editClip(payload: EditClipPayload): Promise<EditClipResponse> {
  const res = await fetch('/api/edit-clip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal merender ulang klip video.');
  }
  return data;
}

export async function fetchClipTranscript(
  sessionFolder: string,
  clipIndex: number,
  startTime: number,
  endTime: number,
  signal?: AbortSignal
): Promise<ClipTranscriptResponse> {
  const qs = new URLSearchParams({ start: String(startTime), end: String(endTime) });
  const res = await fetch(`/api/clip-transcript/${encodeURIComponent(sessionFolder)}/${clipIndex}?${qs}`, { signal });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memuat transkrip klip.');
  }
  return data;
}

export interface UploadFontResponse {
  success: boolean;
  font_name: string;
  family: string;
  filename: string;
  url: string;
  message?: string;
  error?: string;
}

export async function uploadCustomFont(file: File): Promise<UploadFontResponse> {
  const formData = new FormData();
  formData.append('font_file', file);
  const res = await fetch('/api/fonts/upload', {
    method: 'POST',
    body: formData,
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal mengunggah file font.');
  }
  return data;
}

export async function fetchAvailableFonts(): Promise<{
  fonts: Array<{ name: string; family: string; filename: string; url: string; is_custom: boolean }>;
}> {
  const res = await fetch('/api/fonts');
  if (!res.ok) {
    throw new Error('Gagal mengambil daftar font');
  }
  return res.json();
}

export const CAMPAIGN_PLATFORM_OPTIONS: ReadonlyArray<{ value: CampaignPlatform; label: string }> = [
  { value: 'motion_klip', label: 'Motion Klip' },
  { value: 'ternakklip', label: 'TernakKlip' },
  { value: 'ayoklip', label: 'AyoKlip' },
  { value: 'konten_com', label: 'Konten.com' },
  { value: 'clippo', label: 'Clippo' },
  { value: 'catrova', label: 'Catrova' },
  { value: 'discord', label: 'Discord' },
  { value: 'lainnya', label: 'Lainnya' },
];

export function formatPlatformLabel(platform: CampaignPlatform | string): string {
  const found = CAMPAIGN_PLATFORM_OPTIONS.find((item) => item.value === platform);
  return found ? found.label : 'Lainnya';
}

export function formatIdr(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return 'Rp0';
  return `Rp${Math.round(amount).toLocaleString('id-ID')}`;
}

export async function fetchCampaigns(params?: {
  status?: string;
  platform?: string;
}): Promise<{ campaigns: Campaign[]; total: number }> {
  const qs = new URLSearchParams();
  if (params?.status) qs.set('status', params.status);
  if (params?.platform) qs.set('platform', params.platform);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const res = await fetch(`/api/campaigns${suffix}`);
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memuat daftar campaign.');
  }
  return {
    campaigns: Array.isArray(data.campaigns) ? (data.campaigns as Campaign[]) : [],
    total: typeof data.total === 'number' ? data.total : 0,
  };
}

export async function parseCampaignBrief(
  payload: CampaignParsePayload
): Promise<CampaignParseResponse> {
  const res = await fetch('/api/campaigns/parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal membaca brief campaign.');
  }
  return data as CampaignParseResponse;
}

export async function createCampaign(payload: CampaignInput): Promise<Campaign> {
  const res = await fetch('/api/campaigns', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal menyimpan campaign.');
  }
  return data.campaign as Campaign;
}

export async function updateCampaign(
  campaignId: string,
  patch: Partial<CampaignInput>
): Promise<Campaign> {
  const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memperbarui campaign.');
  }
  return data.campaign as Campaign;
}

export async function deleteCampaign(
  campaignId: string
): Promise<{ success: boolean; deleted_id: string }> {
  const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}`, {
    method: 'DELETE',
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal menghapus campaign.');
  }
  return data as { success: boolean; deleted_id: string };
}

export async function fetchCampaignSyncStatus(): Promise<CampaignSyncStatusResponse> {
  const res = await fetch('/api/campaigns/sync/status');
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memeriksa status sync browser.');
  }
  return data as CampaignSyncStatusResponse;
}

export async function openCampaignSyncLoginBrowser(payload: {
  platform: SyncPlatformId;
  url?: string;
}): Promise<CampaignSyncLoginResponse> {
  const res = await fetch('/api/campaigns/sync/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal membuka browser login.');
  }
  return data as CampaignSyncLoginResponse;
}

export async function cancelCampaignSyncLogin(): Promise<{
  status: 'cancelling' | 'idle';
  platform: SyncPlatformId | null;
  message: string;
}> {
  const res = await fetch('/api/campaigns/sync/cancel-login', {
    method: 'POST',
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal membatalkan sesi login browser.');
  }
  return data as {
    status: 'cancelling' | 'idle';
    platform: SyncPlatformId | null;
    message: string;
  };
}

export async function runCampaignSync(payload: {
  platform: SyncPlatformId;
  url?: string;
  max_items?: number;
}): Promise<CampaignSyncResult> {
  const res = await fetch('/api/campaigns/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal menjalankan sync campaign.');
  }
  return data as CampaignSyncResult;
}

export async function enrichCampaignBrief(
  campaignId: string,
  payload: CampaignEnrichPayload
): Promise<CampaignEnrichResponse> {
  const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/enrich-brief`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal melengkapi brief campaign.');
  }
  return data as CampaignEnrichResponse;
}

export async function fetchCampaignSubmissions(
  campaignId: string
): Promise<{ submissions: CampaignSubmission[]; total: number; campaign: Campaign }> {
  const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/submissions`);
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memuat log submission campaign.');
  }
  return {
    submissions: Array.isArray(data.submissions) ? (data.submissions as CampaignSubmission[]) : [],
    total: typeof data.total === 'number' ? data.total : 0,
    campaign: data.campaign as Campaign,
  };
}

export async function createCampaignSubmission(
  campaignId: string,
  payload: CampaignSubmissionInput
): Promise<{ submission: CampaignSubmission; campaign: Campaign | null }> {
  const res = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/submissions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal mencatat submission klip.');
  }
  return {
    submission: data.submission as CampaignSubmission,
    campaign: (data.campaign as Campaign | null) ?? null,
  };
}

export async function updateCampaignSubmission(
  submissionId: string,
  patch: Partial<CampaignSubmissionInput>
): Promise<{ submission: CampaignSubmission; campaign: Campaign | null }> {
  const res = await fetch(`/api/submissions/${encodeURIComponent(submissionId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memperbarui submission klip.');
  }
  return {
    submission: data.submission as CampaignSubmission,
    campaign: (data.campaign as Campaign | null) ?? null,
  };
}

export async function deleteCampaignSubmission(
  submissionId: string
): Promise<{ success: boolean; deleted_id: string; campaign: Campaign | null }> {
  const res = await fetch(`/api/submissions/${encodeURIComponent(submissionId)}`, {
    method: 'DELETE',
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal menghapus submission klip.');
  }
  return {
    success: Boolean(data.success),
    deleted_id: String(data.deleted_id || submissionId),
    campaign: (data.campaign as Campaign | null) ?? null,
  };
}

export function buildDiscordLinks(rawUrl: string): {
  webUrl: string;
  appUrl: string | null;
  isChannelUrl: boolean;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { webUrl: '', appUrl: null, isChannelUrl: false };
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (host === 'discord.gg' && parts[0]) {
      return {
        webUrl: trimmed,
        appUrl: `discord://-/invite/${parts[0]}`,
        isChannelUrl: false,
      };
    }
    if ((host.endsWith('discord.com') || host.endsWith('discordapp.com')) && parts[0] === 'channels' && parts.length >= 3) {
      return {
        webUrl: trimmed,
        appUrl: `discord://discord.com${parsed.pathname}`,
        isChannelUrl: true,
      };
    }
    if ((host.endsWith('discord.com') || host.endsWith('discordapp.com')) && parts[0] === 'invite' && parts[1]) {
      return {
        webUrl: trimmed,
        appUrl: `discord://-/invite/${parts[1]}`,
        isChannelUrl: false,
      };
    }
  } catch {
    // Fall back to raw web URL when URL parsing fails.
  }
  return { webUrl: trimmed, appUrl: null, isChannelUrl: false };
}

export async function auditClip(payload: AuditClipPayload): Promise<AuditClipResponse> {
  const res = await fetch('/api/clips/audit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal mengaudit klip.');
  }
  return data as AuditClipResponse;
}

export async function fetchBgmTracks(): Promise<{ tracks: BgmTrack[]; total: number }> {
  const res = await fetch('/api/bgm');
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memuat daftar BGM lokal.');
  }
  return {
    tracks: Array.isArray(data.tracks) ? (data.tracks as BgmTrack[]) : [],
    total: typeof data.total === 'number' ? data.total : 0,
  };
}

export async function uploadBgmTrack(file: File): Promise<BgmTrack> {
  const formData = new FormData();
  formData.append('bgm_file', file);
  const res = await fetch('/api/bgm/upload', {
    method: 'POST',
    body: formData,
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal mengunggah file BGM.');
  }
  return data.track as BgmTrack;
}

export async function deleteBgmTrack(filename: string): Promise<{ success: boolean; deleted_filename: string }> {
  const res = await fetch(`/api/bgm/${encodeURIComponent(filename)}`, {
    method: 'DELETE',
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal menghapus file BGM.');
  }
  return data as { success: boolean; deleted_filename: string };
}

export async function mixClipBgm(payload: MixBgmPayload): Promise<MixBgmResponse> {
  const res = await fetch('/api/clips/mix-bgm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal mencampur BGM ke video.');
  }
  return data as MixBgmResponse;
}

export async function fetchPublishDraft(
  sessionFolder: string,
  clipIndex: number,
  platform: PublishPlatform = 'tiktok'
): Promise<{ draft: PublishDraft; campaign: Campaign | null }> {
  const qs = new URLSearchParams({ platform });
  const res = await fetch(
    `/api/publish-drafts/${encodeURIComponent(sessionFolder)}/${clipIndex}?${qs.toString()}`
  );
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memuat draft publish.');
  }
  return data as { draft: PublishDraft; campaign: Campaign | null };
}

export async function savePublishDraft(
  sessionFolder: string,
  clipIndex: number,
  payload: Partial<PublishDraft>
): Promise<{ draft: PublishDraft; campaign: Campaign | null }> {
  const res = await fetch(
    `/api/publish-drafts/${encodeURIComponent(sessionFolder)}/${clipIndex}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal menyimpan draft publish.');
  }
  return data as { draft: PublishDraft; campaign: Campaign | null };
}

export async function fetchTunnelStatus(): Promise<TunnelStatus> {
  const res = await fetch('/api/tunnel/status');
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memeriksa status tunnel cloudflared.');
  }
  return data as TunnelStatus;
}

export async function startTunnel(port?: number): Promise<TunnelStatus> {
  const res = await fetch('/api/tunnel/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(port ? { port } : {}),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal menyalakan tunnel cloudflared.');
  }
  return data as TunnelStatus;
}

export async function stopTunnel(): Promise<TunnelStatus> {
  const res = await fetch('/api/tunnel/stop', { method: 'POST' });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal mematikan tunnel cloudflared.');
  }
  return data as TunnelStatus;
}

export async function fetchSocialAccounts(
  platform?: PublishPlatform
): Promise<{ accounts: SocialAccount[]; total: number }> {
  const qs = platform ? `?${new URLSearchParams({ platform }).toString()}` : '';
  const res = await fetch(`/api/social/accounts${qs}`);
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memuat daftar akun media sosial.');
  }
  return data as { accounts: SocialAccount[]; total: number };
}

export async function updateSocialAccount(
  accountId: string,
  patch: { label?: string; niche?: string; is_default?: boolean }
): Promise<{ account: SocialAccount }> {
  const res = await fetch(`/api/social/accounts/${encodeURIComponent(accountId)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memperbarui akun media sosial.');
  }
  return data as { account: SocialAccount };
}

export async function deleteSocialAccount(accountId: string): Promise<{ deleted: boolean; id: string }> {
  const res = await fetch(`/api/social/accounts/${encodeURIComponent(accountId)}`, {
    method: 'DELETE',
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memutus akun media sosial.');
  }
  return data as { deleted: boolean; id: string };
}

export async function refreshSocialAccountToken(accountId: string): Promise<{ account: SocialAccount }> {
  const res = await fetch(`/api/social/accounts/${encodeURIComponent(accountId)}/refresh`, {
    method: 'POST',
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memperbarui token akun media sosial.');
  }
  return data as { account: SocialAccount };
}

export async function syncSocialAccountProfile(accountId: string): Promise<{ account: SocialAccount }> {
  const res = await fetch(`/api/social/accounts/${encodeURIComponent(accountId)}/sync`, {
    method: 'POST',
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal menyinkronkan profil media sosial.');
  }
  return data as { account: SocialAccount };
}

export async function startTikTokOAuth(payload?: {
  redirect_uri?: string;
  label?: string;
  niche?: string;
  auto_tunnel?: boolean;
}): Promise<TikTokAuthStartResponse> {
  const res = await fetch('/api/social/tiktok/auth-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal membuat tautan otorisasi TikTok.');
  }
  return data as TikTokAuthStartResponse;
}

export async function startYouTubeOAuth(payload?: {
  redirect_uri?: string;
  label?: string;
  niche?: string;
}): Promise<YouTubeAuthStartResponse> {
  const res = await fetch('/api/social/youtube/auth-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal membuat tautan otorisasi YouTube.');
  }
  return data as YouTubeAuthStartResponse;
}

export async function fetchSocialOAuthStatus(state: string): Promise<OAuthPollStatusResponse> {
  const res = await fetch(`/api/social/oauth/status/${encodeURIComponent(state)}`);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Gagal memeriksa status otorisasi OAuth.');
  }
  return data as OAuthPollStatusResponse;
}

export async function publishTikTokDraft(
  payload: PublishTikTokDraftPayload
): Promise<PublishTikTokDraftResponse> {
  const res = await fetch('/api/publish/tiktok-draft', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal mengirim klip ke TikTok Draft.');
  }
  return data as PublishTikTokDraftResponse;
}

export async function publishYouTubeShort(
  payload: PublishYouTubePayload
): Promise<PublishYouTubeResponse> {
  const res = await fetch('/api/publish/youtube', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal mengunggah klip ke YouTube Shorts.');
  }
  return data as PublishYouTubeResponse;
}

export async function fetchPublishRecords(
  sessionFolder?: string
): Promise<{ records: PublishDraft[]; total: number }> {
  const qs = sessionFolder ? `?session_folder=${encodeURIComponent(sessionFolder)}` : '';
  const res = await fetch(`/api/publish-records${qs}`);
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memuat riwayat status publish.');
  }
  return data as { records: PublishDraft[]; total: number };
}

export async function createQrTransfer(payload: QrTransferPayload): Promise<QrTransferResponse> {
  const res = await fetch('/api/publish/qr-transfer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal membuat QR transfer ke HP.');
  }
  return data as QrTransferResponse;
}

export interface MotionPlanResponse {
  spec: HybridMotionSpec;
  plan_source: 'ai_director' | 'heuristic_fallback';
  footage_tone: {
    tone: string;
    mean_luma: number;
    warmth: number;
  };
  word_count: number;
  has_hook_mask: boolean;
  hook_mask_start_sec: number | null;
}

export interface MotionRenderedOutput {
  url: string;
  filename: string;
  size_bytes: number;
  is_stale: boolean;
}

export interface MotionRenderJobStatus {
  job_id: string;
  session_folder?: string;
  clip_index?: number;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  stage: string;
  progress: number;
  quality: 'fast' | 'final';
  output_url: string | null;
  filename: string | null;
  size_bytes: number | null;
  hook_mask_url: string | null;
  hook_mask_start_sec: number | null;
  error: string | null;
}

export interface MotionStateResponse {
  spec: HybridMotionSpec | null;
  has_hook_mask: boolean;
  hook_mask_start_sec: number | null;
  rendered_output: MotionRenderedOutput | null;
  is_promoted: boolean;
  can_revert: boolean;
  active_job: MotionRenderJobStatus | null;
}

export interface MotionPromoteResponse {
  success: boolean;
  web_url: string;
  rev_id: string;
  size_bytes: number;
  is_promoted: boolean;
  can_revert: boolean;
  motion_source_url?: string;
}

export async function fetchClipMotionState(
  sessionFolder: string,
  clipIndex: number
): Promise<MotionStateResponse> {
  const qs = new URLSearchParams({
    session_folder: sessionFolder,
    clip_index: String(clipIndex),
  });
  const res = await fetch(`/api/clips/motion/state?${qs.toString()}`);
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memuat state Motion Hybrid.');
  }
  return data as MotionStateResponse;
}

export async function planClipMotion(payload: {
  session_folder: string;
  clip_index: number;
  theme_override?: HybridThemeId | null;
  use_ai?: boolean;
}): Promise<MotionPlanResponse> {
  const res = await fetch('/api/clips/motion/plan', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal membuat rencana Motion Hybrid.');
  }
  return data as MotionPlanResponse;
}

export async function startClipMotionRender(payload: {
  session_folder: string;
  clip_index: number;
  spec: HybridMotionSpec;
  quality: 'fast' | 'final';
  prepare_hook_mask?: boolean;
}): Promise<{ job_id: string; status: string }> {
  const res = await fetch('/api/clips/motion/render', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memulai render Motion Hybrid.');
  }
  return data as { job_id: string; status: string };
}

export async function fetchClipMotionJob(jobId: string): Promise<MotionRenderJobStatus> {
  const res = await fetch(`/api/clips/motion/jobs/${encodeURIComponent(jobId)}`);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Gagal membaca status render Motion Hybrid.');
  }
  return data as MotionRenderJobStatus;
}

export async function cancelClipMotionJob(jobId: string): Promise<MotionRenderJobStatus> {
  const res = await fetch(`/api/clips/motion/jobs/${encodeURIComponent(jobId)}/cancel`, {
    method: 'POST',
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Gagal membatalkan render Motion Hybrid.');
  }
  return data as MotionRenderJobStatus;
}

export async function promoteClipMotion(payload: {
  session_folder: string;
  clip_index: number;
  revert?: boolean;
}): Promise<MotionPromoteResponse> {
  const res = await fetch('/api/clips/motion/promote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok || data.error) {
    throw new Error(data.error || 'Gagal memperbarui klip utama.');
  }
  return data as MotionPromoteResponse;
}


