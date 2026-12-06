import { loadFont as loadInstrumentSerif } from '@remotion/google-fonts/InstrumentSerif';
import { loadFont as loadMontserrat } from '@remotion/google-fonts/Montserrat';
import { loadFont as loadSora } from '@remotion/google-fonts/Sora';
import { loadFont as loadSpaceMono } from '@remotion/google-fonts/SpaceMono';
import type { HybridThemeId, MotionThemeId } from './types';

const sora = loadSora('normal', { weights: ['500', '700', '800'], subsets: ['latin'] });
const montserrat = loadMontserrat('normal', { weights: ['700', '800', '900'], subsets: ['latin'] });
const instrumentSerifItalic = loadInstrumentSerif('italic', { weights: ['400'], subsets: ['latin'] });
const spaceMono = loadSpaceMono('normal', { weights: ['700'], subsets: ['latin'] });

export interface MotionThemePalette {
  id: MotionThemeId;
  label: string;
  displayFont: string;
  bodyFont: string;
  serifItalicFont: string;
  monoFont: string;
  inkPrimary: string;
  inkMuted: string;
  inkDark: string;
  accent: string;
  danger: string;
  tapeBg: string;
  tapeBorder: string;
}

export const MOTION_THEMES: Record<MotionThemeId, MotionThemePalette> = {
  editorial_vox: {
    id: 'editorial_vox',
    label: 'Editorial Vox',
    displayFont: montserrat.fontFamily,
    bodyFont: sora.fontFamily,
    serifItalicFont: instrumentSerifItalic.fontFamily,
    monoFont: spaceMono.fontFamily,
    inkPrimary: '#FFFFFF',
    inkMuted: 'rgba(241, 245, 249, 0.78)',
    inkDark: '#09090E',
    accent: '#FACC15',
    danger: '#F43F5E',
    tapeBg: '#FDE68A',
    tapeBorder: '#D97706',
  },
  kinetic_noir: {
    id: 'kinetic_noir',
    label: 'Kinetic Noir',
    displayFont: sora.fontFamily,
    bodyFont: sora.fontFamily,
    serifItalicFont: instrumentSerifItalic.fontFamily,
    monoFont: spaceMono.fontFamily,
    inkPrimary: '#F8FAFC',
    inkMuted: 'rgba(203, 213, 225, 0.76)',
    inkDark: '#06060A',
    accent: '#22D3EE',
    danger: '#FB7185',
    tapeBg: '#E2E8F0',
    tapeBorder: '#64748B',
  },
  creator_clean: {
    id: 'creator_clean',
    label: 'Creator Clean',
    displayFont: montserrat.fontFamily,
    bodyFont: sora.fontFamily,
    serifItalicFont: instrumentSerifItalic.fontFamily,
    monoFont: spaceMono.fontFamily,
    inkPrimary: '#FFFBEB',
    inkMuted: 'rgba(254, 243, 199, 0.76)',
    inkDark: '#0B0F0D',
    accent: '#34D399',
    danger: '#F43F5E',
    tapeBg: '#FEF08A',
    tapeBorder: '#CA8A04',
  },
};

export function getMotionTheme(themeId: MotionThemeId, accentOverride?: string): MotionThemePalette {
  const base = MOTION_THEMES[themeId] ?? MOTION_THEMES.editorial_vox;
  if (accentOverride && /^#[0-9a-fA-F]{6}$/.test(accentOverride)) {
    return { ...base, accent: accentOverride };
  }
  return base;
}

export interface HybridThemePalette {
  id: HybridThemeId;
  label: string;
  moodTags: string[];
  displayFont: string;
  bodyFont: string;
  monoFont: string;
  bgCenter: string;
  bgMid: string;
  bgEdge: string;
  haloColor: string;
  accent: string;
  accentBright: string;
  accentDeep: string;
  accentInk: string;
  danger: string;
  dangerBright: string;
  positive: string;
  warning: string;
  inkPrimary: string;
  inkMuted: string;
  cardBg: string;
  cardInk: string;
  cardSubtle: string;
  surfaceBg: string;
  surfaceBorder: string;
  tileTop: string;
  tileBottom: string;
  pillBg: string;
  pillBorder: string;
}

export const HYBRID_THEMES: Record<HybridThemeId, HybridThemePalette> = {
  slate_crimson: {
    id: 'slate_crimson',
    label: 'Slate Crimson',
    moodTags: ['trauma', 'luka', 'psikologi', 'medis', 'warning', 'drama'],
    displayFont: montserrat.fontFamily,
    bodyFont: sora.fontFamily,
    monoFont: spaceMono.fontFamily,
    bgCenter: '#1E2738',
    bgMid: '#10151F',
    bgEdge: '#070A10',
    haloColor: 'rgba(244, 63, 94, 0.14)',
    accent: '#F43F5E',
    accentBright: '#FB7185',
    accentDeep: '#BE123C',
    accentInk: '#FFFFFF',
    danger: '#EF4444',
    dangerBright: '#FCA5A5',
    positive: '#34D399',
    warning: '#F59E0B',
    inkPrimary: '#F8FAFC',
    inkMuted: 'rgba(226, 232, 240, 0.72)',
    cardBg: '#F8FAFC',
    cardInk: '#0F172A',
    cardSubtle: '#475569',
    surfaceBg: 'rgba(15, 22, 34, 0.84)',
    surfaceBorder: 'rgba(148, 163, 184, 0.28)',
    tileTop: '#263248',
    tileBottom: '#131A26',
    pillBg: 'rgba(15, 20, 31, 0.9)',
    pillBorder: 'rgba(251, 113, 133, 0.56)',
  },
  olive_finance: {
    id: 'olive_finance',
    label: 'Olive Finance',
    moodTags: ['uang', 'bisnis', 'investasi', 'gaji', 'ekonomi', 'growth'],
    displayFont: montserrat.fontFamily,
    bodyFont: sora.fontFamily,
    monoFont: spaceMono.fontFamily,
    bgCenter: '#2F4410',
    bgMid: '#172307',
    bgEdge: '#090F03',
    haloColor: 'rgba(163, 230, 53, 0.16)',
    accent: '#A3E635',
    accentBright: '#C4F649',
    accentDeep: '#65A30D',
    accentInk: '#0E1705',
    danger: '#EF4444',
    dangerBright: '#FCA5A5',
    positive: '#84CC16',
    warning: '#FBBF24',
    inkPrimary: '#FFFFFF',
    inkMuted: 'rgba(241, 245, 232, 0.72)',
    cardBg: '#F7FAEF',
    cardInk: '#172407',
    cardSubtle: '#4D6333',
    surfaceBg: 'rgba(18, 28, 7, 0.84)',
    surfaceBorder: 'rgba(163, 230, 53, 0.34)',
    tileTop: '#3B5314',
    tileBottom: '#1A2908',
    pillBg: 'rgba(18, 30, 7, 0.88)',
    pillBorder: 'rgba(163, 230, 53, 0.55)',
  },
  midnight_tech: {
    id: 'midnight_tech',
    label: 'Midnight Tech',
    moodTags: ['ai', 'coding', 'tech', 'saas', 'data', 'sistem'],
    displayFont: montserrat.fontFamily,
    bodyFont: sora.fontFamily,
    monoFont: spaceMono.fontFamily,
    bgCenter: '#13294B',
    bgMid: '#0A162B',
    bgEdge: '#050A14',
    haloColor: 'rgba(56, 189, 248, 0.16)',
    accent: '#38BDF8',
    accentBright: '#7DD3FC',
    accentDeep: '#0284C7',
    accentInk: '#051324',
    danger: '#F43F5E',
    dangerBright: '#FDA4AF',
    positive: '#34D399',
    warning: '#FBBF24',
    inkPrimary: '#F8FAFC',
    inkMuted: 'rgba(203, 213, 225, 0.75)',
    cardBg: '#F0F9FF',
    cardInk: '#0C192C',
    cardSubtle: '#475569',
    surfaceBg: 'rgba(10, 22, 43, 0.86)',
    surfaceBorder: 'rgba(56, 189, 248, 0.32)',
    tileTop: '#1A365D',
    tileBottom: '#0C1A33',
    pillBg: 'rgba(10, 22, 43, 0.9)',
    pillBorder: 'rgba(56, 189, 248, 0.55)',
  },
  warm_editorial: {
    id: 'warm_editorial',
    label: 'Warm Editorial',
    moodTags: ['cerita', 'filsafat', 'relasi', 'sejarah', 'hidup', 'edukasi'],
    displayFont: montserrat.fontFamily,
    bodyFont: sora.fontFamily,
    monoFont: spaceMono.fontFamily,
    bgCenter: '#332418',
    bgMid: '#1C140D',
    bgEdge: '#0C0906',
    haloColor: 'rgba(245, 158, 11, 0.15)',
    accent: '#F59E0B',
    accentBright: '#FCD34D',
    accentDeep: '#B45309',
    accentInk: '#1A1106',
    danger: '#EF4444',
    dangerBright: '#FCA5A5',
    positive: '#34D399',
    warning: '#F59E0B',
    inkPrimary: '#FFFBEB',
    inkMuted: 'rgba(254, 243, 199, 0.74)',
    cardBg: '#FFFBEB',
    cardInk: '#1F160D',
    cardSubtle: '#785634',
    surfaceBg: 'rgba(28, 20, 13, 0.86)',
    surfaceBorder: 'rgba(245, 158, 11, 0.34)',
    tileTop: '#453121',
    tileBottom: '#21170F',
    pillBg: 'rgba(28, 20, 13, 0.9)',
    pillBorder: 'rgba(245, 158, 11, 0.56)',
  },
  monochrome_bold: {
    id: 'monochrome_bold',
    label: 'Monochrome Bold',
    moodTags: ['opini', 'debat', 'fakta', 'hottake', 'kontras'],
    displayFont: montserrat.fontFamily,
    bodyFont: sora.fontFamily,
    monoFont: spaceMono.fontFamily,
    bgCenter: '#26262C',
    bgMid: '#141418',
    bgEdge: '#070709',
    haloColor: 'rgba(250, 204, 21, 0.13)',
    accent: '#FACC15',
    accentBright: '#FEF08A',
    accentDeep: '#CA8A04',
    accentInk: '#09090B',
    danger: '#F43F5E',
    dangerBright: '#FDA4AF',
    positive: '#34D399',
    warning: '#F59E0B',
    inkPrimary: '#FAFAFA',
    inkMuted: 'rgba(228, 228, 231, 0.72)',
    cardBg: '#FAFAFA',
    cardInk: '#09090B',
    cardSubtle: '#52525B',
    surfaceBg: 'rgba(20, 20, 24, 0.88)',
    surfaceBorder: 'rgba(250, 204, 21, 0.34)',
    tileTop: '#303038',
    tileBottom: '#18181C',
    pillBg: 'rgba(18, 18, 22, 0.92)',
    pillBorder: 'rgba(250, 204, 21, 0.56)',
  },
};

export function getHybridTheme(
  themeId: HybridThemeId,
  accentOverride?: string
): HybridThemePalette {
  const base = HYBRID_THEMES[themeId] ?? HYBRID_THEMES.slate_crimson;
  if (accentOverride && /^#[0-9a-fA-F]{6}$/.test(accentOverride)) {
    return { ...base, accent: accentOverride, accentBright: accentOverride };
  }
  return base;
}
