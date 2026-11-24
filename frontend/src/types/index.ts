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
  font_family?: string;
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

