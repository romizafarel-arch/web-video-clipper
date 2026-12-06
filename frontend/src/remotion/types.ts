export type MotionThemeId = 'editorial_vox' | 'kinetic_noir' | 'creator_clean';
export type HybridThemeId =
  | 'slate_crimson'
  | 'olive_finance'
  | 'midnight_tech'
  | 'warm_editorial'
  | 'monochrome_bold';
export type BeatMode = 'flow' | 'climax';
export type WordRole = 'normal' | 'hero' | 'serif_italic' | 'muted';
export type AspectRatioId = '9:16' | '1:1' | '16:9';

export type WordFxIcon =
  | 'alert'
  | 'flame'
  | 'check'
  | 'cross'
  | 'arrow_up'
  | 'arrow_down'
  | 'bolt'
  | 'heart';

export type WordFxType =
  | 'none'
  | 'highlight_swipe'
  | 'tape_strip'
  | 'strikethrough'
  | 'underline_draw'
  | 'inline_icon'
  | 'inline_stat'
  | 'inline_image';

export interface WordFx {
  type: WordFxType;
  color?: string;
  icon?: WordFxIcon;
  statValue?: string;
  imageUrl?: string;
}

export interface KineticWord {
  text: string;
  startMs: number;
  endMs: number;
  role: WordRole;
  fx?: WordFx;
  lineBreakBefore?: boolean;
}

export interface DepthBackdropCue {
  text: string;
  subtext?: string;
  color?: string;
  style?: 'giant_stack' | 'ghost_outline' | 'pulse_rings' | 'torn_paper';
  yPercent?: number; // vertical anchor behind speaker's head/shoulders (default 30)
}

export interface KineticBeat {
  id: string;
  startMs: number;
  endMs: number;
  mode: BeatMode;
  zoomScale?: number;
  shake?: number;
  cameraTiltDeg?: number; // subtle 3D camera yaw/tilt (-4..4)
  lightLeakColor?: string;
  climaxGraphic?: 'none' | 'bandage_collage' | 'heartbeat_spike';
  depthBackdrop?: DepthBackdropCue;
  words: KineticWord[];
}

export type MotionTimelineSpec = {
  version: 1;
  videoSrc: string;
  foregroundMaskVideoSrc?: string; // VP9 alpha WebM cutout of speaker for true text-behind-person
  aspectRatio: AspectRatioId;
  fps: number;
  durationInFrames: number;
  theme: MotionThemeId;
  accentColor: string;
  showProgressBar: boolean;
  showAudioWave?: boolean;
  filmGrain?: boolean;
  audioEnergy?: number[]; // Per-frame normalized 0..1 RMS envelope from FFmpeg+NumPy
  beats: KineticBeat[];
};

export function resolveCanvasSize(
  aspectRatio: AspectRatioId,
  scale = 1
): { width: number; height: number } {
  const base =
    aspectRatio === '16:9'
      ? { width: 1920, height: 1080 }
      : aspectRatio === '1:1'
        ? { width: 1080, height: 1080 }
        : { width: 1080, height: 1920 };
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
  return { width: even(base.width), height: even(base.height) };
}

// ============================================================================
// Hybrid Motion Engine v2 (Context-Driven Talking Head + Full-Screen Explainers)
// ============================================================================

export type ToneVariant = 'accent' | 'danger' | 'positive' | 'warning' | 'neutral';

export interface BehindHeadTitleCue {
  eyebrow?: string;
  title: string;
  startMs?: number;
  endMs?: number;
  topPx?: number;
  fontSize?: number;
  accentColor?: string;
}

export interface TalkingCaptionCue {
  id: string;
  startMs: number;
  endMs: number;
  leadText: string;
  highlightText?: string;
  highlightAtMs?: number;
  highlightStyle?: 'accent' | 'pill' | 'solid_pill';
  pillTone?: ToneVariant;
  popSfx?: boolean;
}

export interface TalkingHeadScene {
  kind: 'talking_head';
  id: string;
  startMs: number;
  endMs: number;
  cameraZoom?: {
    from: number;
    to: number;
    originX?: number;
    originY?: number;
  };
  behindHeadTitle?: BehindHeadTitleCue;
  captions: TalkingCaptionCue[];
}

export interface TimedTagCue {
  text: string;
  appearMs: number;
  tone?: ToneVariant;
}

export interface CalloutStageCue {
  appearMs: number;
  prefix?: string;
  highlight: string;
  suffix?: string;
  tone?: ToneVariant;
}

export interface MetaphorStageData {
  archetype: 'metaphor_stage';
  visual: 'wound_bandage' | 'wallet_drain' | 'shield_crack';
  phaseBefore: {
    eyebrow: string;
    title: string;
    titleHighlight: string;
    titleHighlightTone?: ToneVariant;
    bottomPrefix: string;
    bottomHighlight: string;
    bottomSuffix?: string;
  };
  phaseAfter: {
    switchAtMs: number;
    eyebrow: string;
    title: string;
    titleHighlight: string;
    titleHighlightTone?: ToneVariant;
    bottomPrefix: string;
    bottomHighlight: string;
    bottomSuffix?: string;
  };
  rejectAtMs?: number;
  actionAtMs: number;
  statusCard: {
    label: string;
    beforeText: string;
    beforeMetricFrom?: number;
    beforeMetricTo?: number;
    beforeMetricPrefix?: string;
    beforeMetricSuffix?: string;
    beforeTone?: ToneVariant;
    afterText: string;
    afterMetricText: string;
    afterTone?: ToneVariant;
  };
}

export interface SurfaceVsDepthData {
  archetype: 'surface_vs_depth';
  headerPrefix: string;
  headerHighlight: string;
  tags: TimedTagCue[];
  surfaceLabel: string;
  surfaceTitle: string;
  depthLabel: string;
  metricFrom: number;
  metricTo: number;
  metricSuffix?: string;
  milestonesMs?: [number, number, number];
  calloutLabel: string;
  calloutStages: CalloutStageCue[];
}

export interface MetricCounterData {
  archetype: 'metric_counter';
  eyebrow: string;
  titlePrefix: string;
  titleHighlight: string;
  valueFrom: number;
  valueTo: number;
  prefix?: string;
  suffix?: string;
  direction?: 'up' | 'down';
  statusLabel: string;
  statusBefore: string;
  statusAfter: string;
  switchAtMs: number;
  bottomCaption: string;
}

export interface ProcessCycleData {
  archetype: 'process_cycle';
  headerPrefix: string;
  headerHighlight: string;
  tags: TimedTagCue[];
  steps: {
    label: string;
    badge: string;
    appearMs: number;
  }[];
  calloutLabel: string;
  calloutStages: CalloutStageCue[];
}

export interface PillStackData {
  archetype: 'pill_stack';
  eyebrow: string;
  titlePrefix: string;
  titleHighlight: string;
  items: {
    label: string;
    detail?: string;
    appearMs: number;
    tone?: ToneVariant;
  }[];
}

export type ExplainerPayload =
  | MetaphorStageData
  | SurfaceVsDepthData
  | MetricCounterData
  | ProcessCycleData
  | PillStackData;

export interface ExplainerScene {
  kind: 'explainer';
  id: string;
  startMs: number;
  endMs: number;
  payload: ExplainerPayload;
}

export type HybridScene = TalkingHeadScene | ExplainerScene;

export type HybridMotionSpec = {
  version: 2;
  videoSrc: string;
  foregroundMaskVideoSrc?: string;
  foregroundMaskStartSec?: number;
  sfxWhooshSrc?: string;
  sfxPopSrc?: string;
  aspectRatio: AspectRatioId;
  fps: number;
  durationInFrames: number;
  theme: HybridThemeId;
  accentOverride?: string;
  scenes: HybridScene[];
};
