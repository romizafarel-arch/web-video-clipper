import type { FramingMode, GamingLayout } from '../types';

export interface SubtitleVerticalLayout {
  mode: 'bottom' | 'center';
  bottomPercent?: number;
  topPercent?: number;
}

// Mirrors backend motion_subtitles.py `size` adjusted for libass OS/2 line-box vs CSS em-box (~0.8x).
const MOTION_HEIGHT_FRACTION: Record<string, number> = {
  pop_highlight: 0.051,
  neon_pulse: 0.047,
  block_3d: 0.056,
  big_word: 0.095,
  editorial_mix: 0.044,
};

export function getAspectHeightOverWidth(aspectRatio: string = '9:16'): number {
  const parts = aspectRatio.split(':').map((v) => Number(v.trim()));
  if (parts.length === 2 && parts[0] > 0 && parts[1] > 0 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    return parts[1] / parts[0];
  }
  return 16 / 9;
}

export function buildHeightScaledFontSize(
  heightFraction: number,
  aspectRatio: string,
  scaleMult: number,
  minPx: number = 10,
  maxPx: number = 64
): string {
  const cqw = heightFraction * getAspectHeightOverWidth(aspectRatio) * 100 * scaleMult;
  return `clamp(${(minPx * scaleMult).toFixed(1)}px, ${cqw.toFixed(2)}cqw, ${(maxPx * scaleMult).toFixed(1)}px)`;
}

export function getMotionPresetFontSize(
  presetId: string,
  aspectRatio: string,
  scaleMult: number
): string {
  const frac = MOTION_HEIGHT_FRACTION[presetId] ?? MOTION_HEIGHT_FRACTION.pop_highlight;
  const maxPx = presetId === 'big_word' ? 96 : 64;
  return buildHeightScaledFontSize(frac, aspectRatio, scaleMult, presetId === 'big_word' ? 18 : 11, maxPx);
}

// Mirrors clipper.py create_ass_subtitle_file margin_v and motion_subtitles.py allow_center.
export function getSubtitleVerticalLayout(params: {
  aspectRatio?: string;
  framingMode?: FramingMode;
  gamingLayout?: GamingLayout;
  presetId: string;
  position?: 'bottom' | 'center';
}): SubtitleVerticalLayout {
  const {
    aspectRatio = '9:16',
    framingMode = 'podcast',
    gamingLayout = 'cam_top',
    presetId,
    position = 'bottom',
  } = params;

  const isVertical = aspectRatio === '9:16';
  const isGaming = isVertical && framingMode === 'gaming';
  const isDual = isVertical && framingMode === 'dual';
  const allowCenter = !isGaming && !isDual;

  if (position === 'center') {
    return { mode: 'center', topPercent: 50 };
  }
  if (presetId === 'big_word' && allowCenter) {
    return { mode: 'center', topPercent: 47 };
  }
  if (isGaming) {
    return { mode: 'bottom', bottomPercent: gamingLayout === 'cam_bottom' ? 27 : 16 };
  }
  if (isDual) {
    return { mode: 'bottom', bottomPercent: 12 };
  }
  return { mode: 'bottom', bottomPercent: 16 };
}
