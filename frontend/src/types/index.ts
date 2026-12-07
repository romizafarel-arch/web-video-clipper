export interface AppConfig {
  mode_default: string;
  llm_provider: string;
  transcriber_provider: string;
  gemini_model: string;
  gemini_transcriber_model?: string;
  openai_model: string;
  openai_base_url?: string;
  whisper_model: string;
  job_timeout_seconds: number;
  auto_delete_source_video: boolean;
  has_gemini_key: boolean;
  has_openai_key: boolean;
  has_muapi_key: boolean;
  gemini_key_masked?: string;
  openai_key_masked?: string;
  muapi_key_masked?: string;
  has_tiktok_credentials?: boolean;
  tiktok_client_key_masked?: string;
  tiktok_client_secret_masked?: string;
  tiktok_redirect_uri?: string;
  tiktok_scopes?: string;
  has_youtube_credentials?: boolean;
  youtube_client_id_masked?: string;
  youtube_client_secret_masked?: string;
  youtube_redirect_uri?: string;
  youtube_scopes?: string;
}

export type FramingMode = 'podcast' | 'single' | 'center' | 'gaming' | 'dual';
export type GamingLayout = 'cam_top' | 'cam_bottom';
export type TextPresetId =
  | 'hormozi'
  | 'tiktok_punch'
  | 'devon_bold'
  | 'vox_box'
  | 'ali_abdaal'
  | 'aesthetic'
  | 'mrbeast'
  | 'karaoke_bounce'
  | 'cyber_neon'
  | 'retro_synth'
  | 'luxury_gold'
  | 'gaming_rage'
  | 'clean_bottom_bar'
  | 'comic_pow'
  | 'nas_daily'
  | 'netflix_sub'
  | 'matrix_hacker'
  | 'dan_koe'
  | 'fire_flame'
  | 'pastel_vlog'
  // 6 New Viral Presets (2025/2026 Trend)
  | 'brat_lime'
  | 'dymo_tape'
  | 'luxury_serif'
  | 'sticker_pop'
  | 'amber_terminal'
  | 'capcut_glow'
  // Motion presets: per-word animated ASS (backend motion_subtitles.py)
  | 'pop_highlight'
  | 'neon_pulse'
  | 'block_3d'
  | 'big_word'
  | 'editorial_mix'
  // Legacy aliases for backward compatibility
  | 'hormozi_emerald'
  | 'hormozi_fire'
  | 'vox_cinema'
  | 'ali_cyan'
  | 'aesthetic_warm'
  | 'mrbeast_yellow';

export type SubtitleStyle =
  | 'karaoke'
  | 'clean'
  | 'minimal'
  | 'kinetic'
  | 'classic'
  | 'none'
  | TextPresetId;

export type SubtitleFontSizeScale = 'small' | 'medium' | 'large';

export type LLMProvider = 'gemini' | 'openai';
export type TranscriberProvider = 'whisper' | 'gemini';
export type ProcessingMode = 'local' | 'api';

/** Where each point of a clip's virality score came from (see backend viewer_signals.py). */
export interface ScoreBreakdown {
  /** The LLM's own score before any evidence-based adjustment. */
  base: number;
  /** Points from audio energy peaks (screams, laughter). */
  audio: number;
  /** Points from YouTube "Most replayed" heatmap. */
  replay: number;
  /** Points from timestamped viewer comments. */
  comments: number;
  final: number;
  /** True when base + boosts exceeded 100 and was clamped. */
  capped: boolean;
  hook: string;
  reason: string;
  evidence: {
    audio_peak_db?: number | null;
    audio_spikes?: number | null;
    replay_avg?: number | null;
    replay_peak?: number | null;
    comment_mentions: number;
    top_comment?: string | null;
    top_comment_likes?: number | null;
  };
  /** Replay intensity (0-1) across the clip, evenly binned. */
  replay_profile: number[];
}

export interface HistoryShort {
  title?: string;
  hook_sentence?: string;
  enable_sfx?: boolean;
  remove_silence?: boolean;
  score?: number | null;
  score_breakdown?: ScoreBreakdown | null;
  web_url: string;
  vtt_url?: string | null;
  filename: string;
  clip_index?: number;
  folder_name?: string;
  aspect_ratio?: string;
  size_bytes?: number;
  created_at?: string;
  start_time?: number | null;
  end_time?: number | null;
  framing_mode?: FramingMode;
  gaming_preset?: string;
  gaming_layout?: GamingLayout;
  subtitle_style?: SubtitleStyle;
  font_family?: string;
  font_size_scale?: SubtitleFontSizeScale;
}

export interface HistorySession {
  id: string;
  folder_name: string;
  job_id?: string | null;
  url?: string;
  title: string;
  created_at?: string;
  aspect_ratio?: string;
  total_shorts: number;
  total_size_bytes: number;
  shorts: HistoryShort[];
  is_legacy?: boolean;
}

/** A session analyzed but not rendered yet; the user can still pick its clips. */
export interface PendingReview {
  folder_name: string;
  job_id?: string | null;
  url: string;
  created_at: string;
  expires_at: string;
  highlight_count: number;
}

export interface HistoryResponse {
  sessions: HistorySession[];
  pending_reviews: PendingReview[];
  history: HistoryShort[];
  total_videos: number;
}

export interface ReviewHighlight {
  /** Position in the analysis; the render endpoint takes these. */
  index: number;
  title?: string;
  hook_sentence?: string;
  score?: number;
  score_breakdown?: ScoreBreakdown | null;
  start_time: number;
  end_time: number;
  excerpt: string;
}

export interface SessionAnalysis {
  folder_name: string;
  url: string;
  num_clips: number | null;
  duration: number | null;
  source_available: boolean;
  campaign_id?: string | null;
  highlights: ReviewHighlight[];
}

export interface RenderSessionPayload {
  highlight_indexes: number[];
  aspect_ratio: string;
  framing_mode: FramingMode;
  subtitle_style: SubtitleStyle;
  font_family?: string;
  gaming_preset?: string;
  gaming_layout?: GamingLayout;
  enable_sfx?: boolean;
  remove_silence?: boolean;
  auto_delete_source_video?: boolean;
}

export interface ModelOption {
  id: string;
  name: string;
  recommended?: boolean;
  family?: string;
  cost?: number | null;
  description?: string;
  input_fields?: string[];
}

export interface ProviderModelsBundle {
  success?: boolean;
  provider?: string;
  error?: string;
  models?: ModelOption[];
  raw_count?: number;
}

export interface AllModelsResponse {
  gemini?: ProviderModelsBundle;
  openai?: ProviderModelsBundle;
  muapi?: ProviderModelsBundle;
  whisper?: ProviderModelsBundle;
  active?: {
    llm_provider: string;
    gemini_model: string;
    openai_model: string;
    transcriber_provider: string;
    gemini_transcriber_model?: string;
    whisper_model: string;
  };
}

export interface ModelsResponse {
  gemini?: ModelOption[];
  openai?: ModelOption[];
  whisper?: ModelOption[];
  active?: {
    llm_provider: string;
    gemini_model: string;
    openai_model: string;
    transcriber_provider: string;
    gemini_transcriber_model?: string;
    whisper_model: string;
  };
}

export interface ModelTestResponse {
  success: boolean;
  provider?: string;
  model?: string;
  latency_ms?: number;
  reply?: string;
  message?: string;
  error?: string;
}

export interface GeneratePayload {
  url: string;
  mode: string;
  num_clips: number;
  aspect_ratio: string;
  framing_mode: FramingMode;
  subtitle_style: SubtitleStyle;
  format: string;
  llm_provider: string;
  transcriber_provider: string;
  auto_delete_source_video: boolean;
  gemini_model?: string;
  openai_model?: string;
  gemini_transcriber_model?: string;
  whisper_model?: string;
  gaming_preset?: string;
  gaming_layout?: GamingLayout;
  font_family?: string;
  font_size_scale?: SubtitleFontSizeScale;
  cookies_file?: File;
  enable_sfx?: boolean;
  remove_silence?: boolean;
  campaign_id?: string;
}

export interface GeneratedShort {
  title?: string;
  score?: number;
  score_breakdown?: ScoreBreakdown | null;
  web_url?: string;
  clip_url?: string;
  vtt_url?: string;
  filename?: string;
  aspect_ratio?: string;
  start_time?: number;
  end_time?: number;
  summary?: string;
  error?: string;
  framing_mode?: FramingMode;
  gaming_preset?: string;
  gaming_layout?: GamingLayout;
  subtitle_style?: SubtitleStyle;
  font_family?: string;
  hook_sentence?: string;
  enable_sfx?: boolean;
  remove_silence?: boolean;
  clip_index?: number;
}

export interface JobResult {
  session_folder?: string;
  aspect_ratio?: string;
  shorts?: GeneratedShort[];
  stats?: {
    total: number;
    success: number;
    failed: number;
  };
  video_title?: string;
  message?: string;
}

export type JobStatusType =
  | 'queued'
  | 'running'
  | 'canceling'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'timeout'
  | 'interrupted'
  | 'canceled'
  | 'cancelled'
  | 'analyzed';

export interface JobState {
  job_id: string;
  url?: string;
  session_folder?: string;
  status: JobStatusType;
  stage?: string;
  progress?: number;
  logs?: string | string[];
  cancel_reason?: string;
  error?: string;
  result?: JobResult;
  start_time?: number;
}

export interface ActiveJobResponse {
  active: boolean;
  job_id?: string;
  url?: string;
  status?: JobStatusType | 'none';
  stage?: string;
  progress?: number;
  logs?: string | string[];
  result?: JobResult;
  error?: string;
  cancel_reason?: string;
  created_at?: number;
  started_at?: number;
  ended_at?: number;
  elapsed_seconds?: number;
  session_folder?: string;
}

export interface SubtitleCue {
  id: string;
  start: number;
  end: number;
  text: string;
  words?: Array<{
    word: string;
    start: number;
    end: number;
    duration_cs?: number;
  }>;
}

/** A span of source time (seconds) to delete from a clip. */
export interface CutRange {
  start: number;
  end: number;
}

export interface ClipTranscriptWord {
  i: number;
  word: string;
  start: number;
  end: number;
  /** True for hesitation sounds like "eee", "anu", "um". */
  filler: boolean;
}

export interface ClipTranscriptResponse {
  start_time: number;
  end_time: number;
  words: ClipTranscriptWord[];
  has_word_timestamps: boolean;
  /** Cuts already applied to the current render of this clip. */
  cut_ranges: CutRange[];
  source_available: boolean;
  error?: string;
}

export interface EditClipPayload {
  session_folder: string;
  clip_index: number;
  start_time: number;
  end_time: number;
  /** Source-time ranges removed via the transcript editor. When set, subtitles are rebuilt server-side. */
  cut_ranges?: CutRange[];
  segments?: Array<{ start: number; end: number; text: string }>;
  subtitles?: Array<{ start: number; end: number; text: string }>;
  aspect_ratio?: string;
  framing_mode?: FramingMode;
  subtitle_style?: SubtitleStyle;
  gaming_preset?: string;
  gaming_layout?: GamingLayout;
  font_family?: string;
  burn_subtitles?: boolean;
  title?: string;
  hook_sentence?: string;
  enable_sfx?: boolean;
  remove_silence?: boolean;
}

export interface EditClipResponse {
  clip: {
    title: string;
    hook_sentence?: string;
  enable_sfx?: boolean;
  remove_silence?: boolean;
    start_time: number;
    end_time: number;
    score?: number | null;
    aspect_ratio: string;
    framing_mode: FramingMode;
    subtitle_style: SubtitleStyle;
    font_family?: string;
    web_url: string;
    vtt_url?: string | null;
    filename: string;
    clip_index: number;
    folder_name: string;
    rev_id?: string;
    burn_subtitles?: boolean;
    size_bytes?: number;
  };
  error?: string;
  success: boolean;
}

export interface EditableClip {
  session_folder: string;
  clip_index: number;
  title?: string;
  start_time: number;
  end_time: number;
  aspect_ratio?: string;
  web_url: string;
  vtt_url?: string | null;
  framing_mode?: FramingMode;
  gaming_preset?: string;
  gaming_layout?: GamingLayout;
  subtitle_style?: SubtitleStyle;
  font_family?: string;
  font_size_scale?: SubtitleFontSizeScale;
  hook_sentence?: string;
  enable_sfx?: boolean;
  remove_silence?: boolean;
  score?: number | null;
}

export interface User {
  id: string;
  name?: string;
  email?: string;
}

export interface VideoClip {
  id: string;
  title: string;
  startTime: number;
  endTime: number;
  aspectRatio: string;
  subtitleStyle: SubtitleStyle;
  fontFamily?: string;
  fontSizeScale?: SubtitleFontSizeScale;
  videoUrl: string;
  vttUrl?: string;
}

export interface SavedClipItem {
  id: string;
  sessionFolder: string;
  clipIndex: number;
  title: string;
  startTime: number;
  endTime: number;
  aspectRatio: string;
  subtitleStyle: SubtitleStyle;
  fontFamily?: string;
  fontSizeScale?: SubtitleFontSizeScale;
  webUrl: string;
  vttUrl?: string | null;
  savedAt: number;
  blobSize?: number;
}

export interface FontItem {
  id: string;
  name: string;
  family: string;
  category: 'viral' | 'sans' | 'display' | 'custom';
  tag: string;
  sampleWord: string;
  cssClass: string;
  isCustom?: boolean;
  fileName?: string;
  url?: string;
}

export type AppViewMode = 'campaigns' | 'clipper' | 'studio' | 'profile';

export type CampaignPlatform =
  | 'motion_klip'
  | 'ternakklip'
  | 'ayoklip'
  | 'konten_com'
  | 'clippo'
  | 'catrova'
  | 'discord'
  | 'lainnya';

export type ProfitTier = 'green' | 'yellow' | 'red';

export type CampaignStatus = 'active' | 'working' | 'completed' | 'archived';

export type BriefReadiness = 'ready' | 'needs_brief';

export interface CampaignPublishStats {
  total: number;
  draft: number;
  queued: number;
  published: number;
  failed: number;
}

export type SubmissionPayoutStatus = 'pending' | 'approved' | 'paid' | 'rejected';

export interface CampaignSubmissionStats {
  submitted_count: number;
  total_views: number;
  estimated_payout_idr: number;
  paid_idr: number;
  pending_count: number;
  approved_count: number;
  paid_count: number;
  rejected_count: number;
}

export interface CampaignSubmission {
  id: string;
  campaign_id: string;
  publish_record_id: string | null;
  platform: PublishPlatform;
  post_url: string;
  clip_title: string;
  views_count: number;
  payout_idr: number;
  payout_status: SubmissionPayoutStatus;
  notes: string;
  submitted_at: string;
  updated_at: string;
}

export interface CampaignSubmissionInput {
  platform?: PublishPlatform;
  post_url?: string;
  clip_title?: string;
  views_count?: number;
  payout_idr?: number | null;
  payout_status?: SubmissionPayoutStatus;
  notes?: string;
  publish_record_id?: string | null;
}

export interface Campaign {
  id: string;
  platform: CampaignPlatform;
  external_id?: string | null;
  title: string;
  creator_name: string;
  source_url: string;
  campaign_url: string;
  discord_url: string;
  personal_notes: string;
  cpm_idr: number;
  total_budget_idr: number;
  remaining_budget_pct: number;
  budget_pct_known?: boolean;
  prev_budget_pct?: number | null;
  prev_budget_at?: string | null;
  burn_rate_pct_per_hour?: number | null;
  estimated_hours_to_empty?: number | null;
  views_to_cap?: number | null;
  per_clip_cap_idr: number;
  competitor_count: number;
  deadline_at: string | null;
  min_duration_sec: number;
  max_duration_sec: number;
  required_hashtags: string[];
  forbidden_rules: string;
  sound_note: string;
  raw_brief: string;
  profit_score: number;
  profit_tier: ProfitTier;
  score_reasons: string[];
  brief_readiness?: BriefReadiness;
  status: CampaignStatus;
  publish_stats?: CampaignPublishStats;
  submission_stats?: CampaignSubmissionStats;
  created_at: string;
  updated_at: string;
}

export interface CampaignInput {
  id?: string;
  platform: CampaignPlatform;
  external_id?: string | null;
  title: string;
  creator_name?: string;
  source_url?: string;
  campaign_url?: string;
  discord_url?: string;
  personal_notes?: string;
  cpm_idr: number;
  total_budget_idr?: number;
  remaining_budget_pct: number;
  budget_pct_known?: boolean;
  per_clip_cap_idr?: number;
  competitor_count?: number;
  deadline_at?: string | null;
  min_duration_sec?: number;
  max_duration_sec?: number;
  required_hashtags?: string[];
  forbidden_rules?: string;
  sound_note?: string;
  raw_brief?: string;
  status?: CampaignStatus;
}

export interface CampaignParsePayload {
  raw_text: string;
  image_base64?: string;
  platform_hint?: CampaignPlatform | '';
  save?: boolean;
}

export interface CampaignDraft extends CampaignInput {
  creator_name: string;
  source_url: string;
  campaign_url: string;
  discord_url: string;
  personal_notes: string;
  total_budget_idr: number;
  per_clip_cap_idr: number;
  competitor_count: number;
  deadline_at: string | null;
  min_duration_sec: number;
  max_duration_sec: number;
  required_hashtags: string[];
  forbidden_rules: string;
  sound_note: string;
  raw_brief: string;
  profit_score: number;
  profit_tier: ProfitTier;
  score_reasons: string[];
  brief_readiness?: BriefReadiness;
}

export interface CampaignParseResponse {
  campaign: CampaignDraft;
  saved: boolean;
}

export interface CampaignEnrichPayload {
  raw_text?: string;
  image_base64?: string;
  discord_url?: string;
}

export interface CampaignEnrichResponse {
  status: CampaignSyncStatusCode;
  campaign: Campaign;
  message: string;
  install_hint?: string;
}

export type SyncPlatformId = 'motion_klip' | 'ternakklip' | 'discord';

export type CampaignSyncStatusCode =
  | 'ok'
  | 'login_required'
  | 'blocked_challenge'
  | 'playwright_missing'
  | 'busy'
  | 'empty'
  | 'error';

export type SyncSessionState = 'connected' | 'needs_login' | 'unverified';

export interface CampaignSyncPlatformInfo {
  id: SyncPlatformId;
  label: string;
  default_url: string;
  session_state?: SyncSessionState;
  last_login_at?: string | null;
  last_sync_at?: string | null;
  last_synced_count?: number;
}

export interface CampaignSyncProgress {
  active: boolean;
  platform: SyncPlatformId | null;
  stage: 'idle' | 'opening_browser' | 'reading_list' | 'enriching_details' | 'saving' | string;
  detail_current: number;
  detail_total: number;
  message: string;
}

export interface CampaignSyncStatusResponse {
  playwright_installed: boolean;
  profile_exists: boolean;
  profile_dir: string;
  login_browser_open: boolean;
  login_platform: SyncPlatformId | null;
  last_login_error: string | null;
  sync_progress?: CampaignSyncProgress;
  platforms: CampaignSyncPlatformInfo[];
  install_hint: string;
}

export interface CampaignSyncLoginResponse {
  status: 'browser_opened' | 'playwright_missing' | 'busy';
  platform: SyncPlatformId;
  platform_label: string;
  target_url: string;
  profile_dir?: string;
  message: string;
  install_hint?: string;
}

export interface CampaignSyncResult {
  status: CampaignSyncStatusCode;
  platform: SyncPlatformId;
  platform_label: string;
  target_url: string;
  final_url: string;
  extraction_mode: 'selector' | 'llm_fallback' | 'none';
  synced_count: number;
  created_count: number;
  updated_count: number;
  campaigns: Campaign[];
  message: string;
  install_hint?: string;
}

export type PublishPlatform = 'tiktok' | 'instagram' | 'youtube';
export type PublishStatus = 'draft' | 'queued' | 'published' | 'failed';
export type AuditReadiness = 'ready' | 'needs_fix' | 'blocked';
export type AuditCheckStatus = 'pass' | 'warn' | 'fail';

export interface AuditCheckItem {
  id: string;
  label: string;
  status: AuditCheckStatus;
  detail: string;
}

export interface ClipAuditMetadata {
  duration_sec: number;
  width: number;
  height: number;
  video_codec: string;
  audio_codec: string;
  has_audio: boolean;
  faststart: boolean;
  intro_dead_air_sec: number;
  size_bytes: number;
}

export interface ClipAuditResult {
  readiness: AuditReadiness;
  score: number;
  metadata: ClipAuditMetadata;
  checks: AuditCheckItem[];
  hook_audit: {
    first_3s_text: string;
    score: number | null;
    verdict: 'kuat' | 'cukup' | 'lemah' | null;
    feedback: string;
  };
  brief_audit: {
    compliance: 'patuh' | 'perlu_cek' | 'melanggar';
    notes: string[];
  };
  caption_suggestions: string[];
  missing_hashtags: string[];
  ai_used: boolean;
  ai_error: string | null;
}

export interface BgmTrack {
  filename: string;
  name: string;
  size_bytes: number;
  url: string;
}

export interface PublishDraft {
  id: string | null;
  session_folder: string;
  clip_index: number;
  campaign_id: string | null;
  account_id: string | null;
  platform: PublishPlatform;
  caption: string;
  hashtags: string[];
  bgm_filename: string | null;
  bgm_volume: number;
  audit_result: Partial<ClipAuditResult>;
  publish_status: PublishStatus;
  remote_publish_id: string | null;
  published_at: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface AuditClipPayload {
  session_folder: string;
  clip_index: number;
  campaign_id?: string | null;
  platform?: PublishPlatform;
  caption?: string;
  hashtags?: string[];
  title?: string;
  run_ai?: boolean;
  save_draft?: boolean;
}

export interface AuditClipResponse {
  audit: ClipAuditResult;
  campaign: Campaign | null;
  campaign_id: string | null;
}

export interface MixBgmPayload {
  session_folder: string;
  clip_index: number;
  bgm_filename: string | null;
  bgm_volume?: number;
  platform?: PublishPlatform;
}

export interface MixBgmResponse {
  success: boolean;
  web_url: string;
  rev_id: string;
  size_bytes: number;
  bgm_filename: string | null;
  bgm_volume: number;
  draft: PublishDraft;
}

export type SocialTokenStatus = 'valid' | 'expiring' | 'expired' | 'missing';

export interface SocialAccount {
  id: string;
  platform: PublishPlatform;
  label: string;
  niche: string;
  external_user_id: string | null;
  username: string;
  avatar_url?: string;
  followers_count?: number;
  video_count?: number;
  likes_count?: number;
  profile_synced_at?: string | null;
  scopes?: string;
  token_expires_at: string | null;
  refresh_expires_at: string | null;
  is_default: boolean;
  has_access_token: boolean;
  has_refresh_token: boolean;
  token_status: SocialTokenStatus;
  created_at: string;
  updated_at: string;
}

export interface OAuthPollStatusResponse {
  state: string;
  platform: string;
  status: 'pending' | 'processing' | 'completed' | 'failed' | 'expired';
  account: SocialAccount | null;
  error: string | null;
}

export interface TunnelStatus {
  running: boolean;
  public_url: string | null;
  port: number | null;
  pid: number | null;
  started_at: string | null;
  binary_available: boolean;
  binary_path: string;
  last_error: string | null;
}

export interface TikTokAuthStartResponse {
  auth_url: string;
  redirect_uri: string;
  state: string;
  scopes: string;
  tunnel_url: string | null;
  expires_in_sec: number;
}

export interface YouTubeAuthStartResponse {
  auth_url: string;
  redirect_uri: string;
  state: string;
  scopes: string;
  expires_in_sec: number;
}

export type YouTubePrivacyStatus = 'private' | 'unlisted' | 'public';

export interface PublishYouTubePayload {
  session_folder: string;
  clip_index: number;
  account_id?: string | null;
  campaign_id?: string | null;
  title?: string;
  caption?: string;
  hashtags?: string[];
  privacy_status?: YouTubePrivacyStatus;
}

export interface PublishYouTubeResponse {
  success: boolean;
  video_id: string;
  watch_url: string;
  privacy_status: YouTubePrivacyStatus;
  title: string;
  account_id: string;
  account_label: string;
  username: string;
  uploaded_bytes: number;
  message: string;
  draft: PublishDraft;
}

export interface PublishTikTokDraftPayload {
  session_folder: string;
  clip_index: number;
  account_id?: string | null;
  campaign_id?: string | null;
  caption?: string;
  hashtags?: string[];
}

export interface PublishTikTokDraftResponse {
  success: boolean;
  publish_id: string;
  status: string;
  account_id: string;
  account_label: string;
  username: string;
  uploaded_bytes: number;
  total_chunks: number;
  chunk_size: number;
  message: string;
  draft: PublishDraft;
}

export interface QrTransferPayload {
  session_folder: string;
  clip_index: number;
  caption?: string;
  hashtags?: string[];
  title?: string;
  use_tunnel?: boolean;
}

export interface QrTransferResponse {
  token: string;
  mode: 'lan' | 'tunnel';
  share_url: string;
  lan_url: string;
  tunnel_url: string | null;
  download_url: string;
  qr_data_uri: string;
  expires_at: string;
  ttl_seconds: number;
  publish_pack_text: string;
  filename: string;
  lan_warning: string | null;
}

