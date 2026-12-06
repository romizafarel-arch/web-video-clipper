import React from 'react';
import {
  AbsoluteFill,
  Easing,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import type { HybridThemePalette } from '../themes';
import type {
  CalloutStageCue,
  ExplainerPayload,
  MetaphorStageData,
  MetricCounterData,
  PillStackData,
  ProcessCycleData,
  SurfaceVsDepthData,
  ToneVariant,
} from '../types';

export const BOUNCE_SPRING = { damping: 13, stiffness: 175, mass: 0.75 };
export const SMOOTH_SPRING = { damping: 18, stiffness: 140, mass: 0.85 };

export function resolveToneColor(
  tone: ToneVariant | undefined,
  theme: HybridThemePalette
): string {
  switch (tone) {
    case 'danger':
      return theme.dangerBright;
    case 'positive':
      return theme.positive;
    case 'warning':
      return theme.warning;
    case 'neutral':
      return theme.inkPrimary;
    case 'accent':
    default:
      return theme.accentBright;
  }
}

export function resolveCardToneColors(
  tone: ToneVariant | undefined,
  theme: HybridThemePalette
): { bg: string; fg: string; dot: string } {
  switch (tone) {
    case 'danger':
      return { bg: 'rgba(239, 68, 68, 0.13)', fg: '#DC2626', dot: '#DC2626' };
    case 'warning':
      return { bg: 'rgba(217, 119, 6, 0.13)', fg: '#B45309', dot: '#D97706' };
    case 'positive':
      return { bg: 'rgba(16, 185, 129, 0.14)', fg: '#047857', dot: '#10B981' };
    case 'neutral':
      return { bg: 'rgba(15, 23, 42, 0.08)', fg: theme.cardInk, dot: theme.cardSubtle };
    case 'accent':
    default:
      return { bg: 'rgba(15, 23, 42, 0.09)', fg: theme.accentDeep, dot: theme.accent };
  }
}

export const ThemedBackdrop: React.FC<{ theme: HybridThemePalette }> = ({
  theme,
}) => {
  const frame = useCurrentFrame();
  const pulse = 1 + Math.sin(frame * 0.06) * 0.035;

  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(circle at 50% 44%, ${theme.bgCenter} 0%, ${theme.bgMid} 54%, ${theme.bgEdge} 100%)`,
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '43%',
          width: 780,
          height: 780,
          marginLeft: -390,
          marginTop: -390,
          borderRadius: '50%',
          background: `radial-gradient(circle, ${theme.haloColor} 0%, transparent 70%)`,
          scale: `${pulse}`,
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          opacity: 0.065,
          backgroundImage:
            'radial-gradient(rgba(255,255,255,0.7) 1.5px, transparent 1.5px)',
          backgroundSize: '42px 42px',
        }}
      />
    </AbsoluteFill>
  );
};

export const StatusPillBadge: React.FC<{
  text: string;
  delayFrames?: number;
  dotColor?: string;
  solid?: boolean;
  theme: HybridThemePalette;
}> = ({ text, delayFrames = 0, dotColor, solid = false, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (frame < delayFrames) return null;

  const progress = spring({
    fps,
    frame: Math.max(0, frame - delayFrames),
    config: BOUNCE_SPRING,
  });

  const resolvedDot = dotColor ?? theme.accent;

  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 14,
        padding: solid ? '15px 32px' : '13px 28px',
        borderRadius: 999,
        backgroundColor: solid ? theme.accent : theme.pillBg,
        border: solid
          ? `2px solid ${theme.accentBright}`
          : `2px solid ${theme.pillBorder}`,
        boxShadow: solid
          ? '0 14px 36px rgba(0, 0, 0, 0.36)'
          : '0 12px 30px rgba(0, 0, 0, 0.48)',
        scale: `${interpolate(progress, [0, 1], [0.72, 1])}`,
        opacity: interpolate(progress, [0, 0.35], [0, 1], {
          extrapolateRight: 'clamp',
        }),
        translate: `0px ${interpolate(progress, [0, 1], [20, 0])}px`,
      }}
    >
      {!solid && (
        <span
          style={{
            width: 14,
            height: 14,
            borderRadius: '50%',
            backgroundColor: resolvedDot,
            boxShadow: `0 0 14px ${resolvedDot}`,
            flexShrink: 0,
          }}
        />
      )}
      <span
        style={{
          fontFamily: theme.displayFont,
          fontWeight: 900,
          fontSize: solid ? 44 : 30,
          letterSpacing: solid ? '0.02em' : '0.07em',
          color: solid ? theme.accentInk : theme.inkPrimary,
          textTransform: 'uppercase',
          lineHeight: 1.05,
        }}
      >
        {text}
      </span>
    </div>
  );
};

function pickActiveCallout(
  stages: CalloutStageCue[],
  absMs: number
): CalloutStageCue | undefined {
  let active = stages[0];
  for (const s of stages) {
    if (absMs >= s.appearMs) active = s;
  }
  return active;
}

const MetaphorStageView: React.FC<{
  data: MetaphorStageData;
  sceneStartMs: number;
  durationInFrames: number;
  theme: HybridThemePalette;
}> = ({ data, sceneStartMs, durationInFrames, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const enter = spring({ fps, frame, config: SMOOTH_SPRING });
  const exitOpacity = interpolate(
    frame,
    [Math.max(0, durationInFrames - 8), durationInFrames],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  const switchFrame = Math.max(
    0,
    Math.round(((data.phaseAfter.switchAtMs - sceneStartMs) / 1000) * fps)
  );
  const actionFrame = Math.max(
    0,
    Math.round(((data.actionAtMs - sceneStartMs) / 1000) * fps)
  );
  const rejectFrame =
    data.rejectAtMs !== undefined
      ? Math.max(0, Math.round(((data.rejectAtMs - sceneStartMs) / 1000) * fps))
      : Math.max(12, Math.round(switchFrame * 0.45));

  const isAfterHeader = frame >= switchFrame;
  const isActionApplied = frame >= actionFrame;

  const headerSwap = spring({
    fps,
    frame: Math.max(0, frame - switchFrame),
    config: BOUNCE_SPRING,
  });

  const dropIn = spring({
    fps,
    frame: Math.max(0, frame - Math.max(8, rejectFrame - 14)),
    config: BOUNCE_SPRING,
  });
  const crossIn = spring({
    fps,
    frame: Math.max(0, frame - rejectFrame),
    config: { damping: 11, stiffness: 220, mass: 0.7 },
  });
  const dropFadeOut = interpolate(
    frame,
    [Math.max(0, switchFrame - 4), switchFrame + 6],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  const slap = spring({
    fps,
    frame: Math.max(0, frame - actionFrame),
    config: { damping: 12, stiffness: 190, mass: 0.75 },
  });
  const slapY = interpolate(slap, [0, 1], [-240, 0]);
  const slapScale = interpolate(slap, [0, 0.7, 1], [1.26, 0.96, 1]);
  const slapOpacity = interpolate(
    frame,
    [Math.max(0, actionFrame - 2), actionFrame + 3],
    [0, 1],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  const cardPop = spring({
    fps,
    frame: Math.max(0, frame - 8),
    config: BOUNCE_SPRING,
  });

  const pulse = 1 + Math.sin(frame * 0.24) * 0.14;
  const orbitAngle = frame * 0.08;

  const metricFrom = data.statusCard.beforeMetricFrom ?? 30;
  const metricTo = data.statusCard.beforeMetricTo ?? 0;
  const liveBeforeVal = Math.round(
    interpolate(frame, [8, Math.max(18, rejectFrame + 4)], [metricFrom, metricTo], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.out(Easing.cubic),
    })
  );

  const activePhase = isAfterHeader ? data.phaseAfter : data.phaseBefore;
  const cardTone = resolveCardToneColors(
    isActionApplied ? data.statusCard.afterTone ?? 'danger' : data.statusCard.beforeTone ?? 'warning',
    theme
  );

  const isWallet = data.visual === 'wallet_drain';

  return (
    <AbsoluteFill style={{ opacity: exitOpacity }}>
      <AbsoluteFill
        style={{
          padding: '215px 64px 235px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          scale: `${interpolate(enter, [0, 1], [0.94, 1])}`,
          opacity: interpolate(enter, [0, 0.3], [0, 1], {
            extrapolateRight: 'clamp',
          }),
        }}
      >
        {/* TOP HEADER */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 10,
            textAlign: 'center',
            translate: isAfterHeader
              ? `0px ${interpolate(headerSwap, [0, 1], [18, 0])}px`
              : '0px 0px',
          }}
        >
          <div
            style={{
              fontFamily: theme.bodyFont,
              fontWeight: 700,
              fontSize: 32,
              letterSpacing: '0.14em',
              color: theme.inkMuted,
              textTransform: 'uppercase',
            }}
          >
            {activePhase.eyebrow}
          </div>
          <div
            style={{
              fontFamily: theme.displayFont,
              fontWeight: 900,
              fontSize: 64,
              lineHeight: 1.05,
              letterSpacing: '-0.02em',
              color: theme.inkPrimary,
              textTransform: 'uppercase',
            }}
          >
            {activePhase.title}{' '}
            <span
              style={{
                color: resolveToneColor(
                  activePhase.titleHighlightTone ?? 'accent',
                  theme
                ),
              }}
            >
              {activePhase.titleHighlight}
            </span>
          </div>
        </div>

        {/* CENTERPIECE 2.5D VECTOR ILLUSTRATION */}
        <div
          style={{
            position: 'relative',
            width: 780,
            height: 620,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <svg
            width="780"
            height="620"
            viewBox="0 0 780 620"
            style={{ overflow: 'visible' }}
          >
            <defs>
              <radialGradient id="stageWoundGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor={theme.danger} stopOpacity="0.88" />
                <stop offset="55%" stopColor="#991B1B" stopOpacity="0.34" />
                <stop offset="100%" stopColor={theme.danger} stopOpacity="0" />
              </radialGradient>
              <linearGradient id="stageTile" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor={theme.tileTop} />
                <stop offset="100%" stopColor={theme.tileBottom} />
              </linearGradient>
              {/* Realistic warm medical bandage palette (never neon green!) */}
              <linearGradient id="medicalBandage" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#F5E6D0" />
                <stop offset="52%" stopColor="#E2C7A2" />
                <stop offset="100%" stopColor="#C8A275" />
              </linearGradient>
              <linearGradient id="medicalGauze" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#FFFFFF" />
                <stop offset="100%" stopColor="#E9EEF5" />
              </linearGradient>
              <filter id="stageShadow" x="-30%" y="-30%" width="160%" height="160%">
                <feDropShadow
                  dx="0"
                  dy="22"
                  stdDeviation="18"
                  floodColor="#020408"
                  floodOpacity="0.6"
                />
              </filter>
            </defs>

            {/* Base rounded dark tile */}
            <rect
              x="165"
              y="120"
              width="450"
              height="380"
              rx="68"
              fill="url(#stageTile)"
              stroke={theme.surfaceBorder}
              strokeWidth="3"
              filter="url(#stageShadow)"
            />

            {!isWallet ? (
              <>
                <circle
                  cx="390"
                  cy="310"
                  r={155 * pulse}
                  fill="url(#stageWoundGlow)"
                  opacity={isActionApplied ? 0.92 : 0.8}
                />

                {/* Central wound / crack */}
                <g>
                  <ellipse
                    cx="390"
                    cy="310"
                    rx="98"
                    ry="42"
                    fill="#7F1D1D"
                    stroke="#FB7185"
                    strokeWidth="4"
                  />
                  <path
                    d="M 312 310 Q 352 292 390 310 T 468 310"
                    fill="none"
                    stroke="#FECDD3"
                    strokeWidth="7"
                    strokeLinecap="round"
                  />
                </g>

                {/* Orbiting infection particles */}
                {[0, 1.55, 3.1, 4.65].map((offset, idx) => {
                  const r = isActionApplied ? 138 : 114;
                  const cx = 390 + Math.cos(orbitAngle + offset) * r;
                  const cy = 310 + Math.sin(orbitAngle + offset) * (r * 0.62);
                  return (
                    <g key={idx} opacity={0.92}>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={idx % 2 === 0 ? 12 : 9}
                        fill="#FB7185"
                      />
                      <circle
                        cx={cx}
                        cy={cy}
                        r={idx % 2 === 0 ? 21 : 15}
                        fill="none"
                        stroke="rgba(251, 113, 133, 0.45)"
                        strokeWidth="2.5"
                      />
                    </g>
                  );
                })}

                {/* Rejected Antiseptic Clean Drop + Red X Stamp */}
                {frame >= Math.max(8, rejectFrame - 14) && dropFadeOut > 0.01 && (
                  <g
                    opacity={dropFadeOut}
                    transform={`translate(565, 165) scale(${interpolate(
                      dropIn,
                      [0, 1],
                      [0.5, 1]
                    )})`}
                  >
                    <circle
                      cx="0"
                      cy="0"
                      r="66"
                      fill={theme.surfaceBg}
                      stroke="rgba(251, 113, 133, 0.72)"
                      strokeWidth="3.5"
                    />
                    <path
                      d="M 0 -34 C 18 -8 28 4 28 18 A 28 28 0 1 1 -28 18 C -28 4 -18 -8 0 -34 Z"
                      fill="#38BDF8"
                    />
                    <circle cx="-8" cy="14" r="5" fill="#E0F2FE" />

                    {frame >= rejectFrame && (
                      <g
                        transform={`scale(${interpolate(
                          crossIn,
                          [0, 1],
                          [1.8, 1]
                        )})`}
                        opacity={interpolate(crossIn, [0, 0.3], [0, 1], {
                          extrapolateRight: 'clamp',
                        })}
                      >
                        <line
                          x1="-38"
                          y1="-38"
                          x2="38"
                          y2="38"
                          stroke="#EF4444"
                          strokeWidth="12"
                          strokeLinecap="round"
                        />
                        <line
                          x1="38"
                          y1="-38"
                          x2="-38"
                          y2="38"
                          stroke="#EF4444"
                          strokeWidth="12"
                          strokeLinecap="round"
                        />
                      </g>
                    )}
                  </g>
                )}

                {/* Warm Medical Bandage Slapping Over Wound */}
                {frame >= Math.max(0, actionFrame - 2) && (
                  <g
                    opacity={slapOpacity}
                    transform={`translate(390, ${310 + slapY}) rotate(-11) scale(${slapScale})`}
                    filter="url(#stageShadow)"
                  >
                    <rect
                      x="-212"
                      y="-68"
                      width="424"
                      height="136"
                      rx="68"
                      fill="url(#medicalBandage)"
                      stroke="#FAF0E1"
                      strokeWidth="3.5"
                    />
                    <rect
                      x="-82"
                      y="-52"
                      width="164"
                      height="104"
                      rx="24"
                      fill="url(#medicalGauze)"
                      stroke="rgba(139, 111, 71, 0.25)"
                      strokeWidth="2.5"
                    />
                    {[-155, -125, 125, 155].map((dx) =>
                      [-24, 0, 24].map((dy) => (
                        <circle
                          key={`${dx}-${dy}`}
                          cx={dx}
                          cy={dy}
                          r="5.5"
                          fill="#8B6F47"
                          opacity="0.52"
                        />
                      ))
                    )}
                  </g>
                )}
              </>
            ) : (
              /* Generic wallet drain icon for finance context */
              <g transform="translate(390, 310)">
                <rect
                  x="-135"
                  y="-90"
                  width="270"
                  height="180"
                  rx="36"
                  fill={theme.accent}
                  filter="url(#stageShadow)"
                />
                <rect
                  x="40"
                  y="-30"
                  width="110"
                  height="60"
                  rx="20"
                  fill={theme.cardBg}
                />
                <circle cx="72" cy="0" r="12" fill={theme.accentDeep} />
              </g>
            )}
          </svg>
        </div>

        {/* BOTTOM LIVE STATUS CARD + SYNCED CAPTION */}
        <div
          style={{
            width: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 28,
          }}
        >
          <div
            style={{
              width: '92%',
              backgroundColor: theme.cardBg,
              borderRadius: 28,
              padding: '26px 34px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              boxShadow: '0 20px 50px rgba(0,0,0,0.45)',
              scale: `${interpolate(cardPop, [0, 1], [0.88, 1])}`,
              opacity: interpolate(cardPop, [0, 0.3], [0, 1], {
                extrapolateRight: 'clamp',
              }),
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span
                style={{
                  fontFamily: theme.bodyFont,
                  fontWeight: 700,
                  fontSize: 22,
                  letterSpacing: '0.1em',
                  color: theme.cardSubtle,
                  textTransform: 'uppercase',
                }}
              >
                {data.statusCard.label}
              </span>
              <span
                style={{
                  fontFamily: theme.displayFont,
                  fontWeight: 900,
                  fontSize: 30,
                  color: theme.cardInk,
                  textTransform: 'uppercase',
                }}
              >
                {isActionApplied
                  ? data.statusCard.afterText
                  : data.statusCard.beforeText}
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '12px 22px',
                borderRadius: 16,
                backgroundColor: cardTone.bg,
              }}
            >
              <span
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: '50%',
                  backgroundColor: cardTone.dot,
                }}
              />
              <span
                style={{
                  fontFamily: theme.monoFont,
                  fontWeight: 700,
                  fontSize: 34,
                  fontVariantNumeric: 'tabular-nums',
                  color: cardTone.fg,
                }}
              >
                {isActionApplied
                  ? data.statusCard.afterMetricText
                  : `${data.statusCard.beforeMetricPrefix ?? ''}${liveBeforeVal}${data.statusCard.beforeMetricSuffix ?? '%'}`}
              </span>
            </div>
          </div>

          <div
            style={{
              fontFamily: theme.displayFont,
              fontWeight: 900,
              fontSize: 42,
              letterSpacing: '0.02em',
              color: theme.inkPrimary,
              textAlign: 'center',
              textTransform: 'uppercase',
            }}
          >
            {activePhase.bottomPrefix}{' '}
            <span
              style={{
                color: resolveToneColor(
                  activePhase.titleHighlightTone ?? 'accent',
                  theme
                ),
              }}
            >
              {activePhase.bottomHighlight}
            </span>
            {activePhase.bottomSuffix ? ` ${activePhase.bottomSuffix}` : ''}
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const SurfaceVsDepthView: React.FC<{
  data: SurfaceVsDepthData;
  sceneStartMs: number;
  durationInFrames: number;
  theme: HybridThemePalette;
}> = ({ data, sceneStartMs, durationInFrames, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const absMs = sceneStartMs + (frame / fps) * 1000;

  const enter = spring({ fps, frame, config: SMOOTH_SPRING });
  const exitOpacity = interpolate(
    frame,
    [Math.max(0, durationInFrames - 5), durationInFrames],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  const m1 = data.milestonesMs?.[0] ?? sceneStartMs + 2500;
  const m2 = data.milestonesMs?.[1] ?? sceneStartMs + 3800;
  const m3 = data.milestonesMs?.[2] ?? sceneStartMs + 5000;

  const metricVal = Math.round(
    interpolate(
      absMs,
      [sceneStartMs + 250, m1, m2, m3],
      [
        data.metricFrom,
        Math.round(data.metricFrom + (data.metricTo - data.metricFrom) * 0.55),
        Math.round(data.metricFrom + (data.metricTo - data.metricFrom) * 0.88),
        data.metricTo,
      ],
      {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.bezier(0.25, 0.9, 0.35, 1),
      }
    )
  );

  const pct = Math.min(
    100,
    Math.max(0, ((metricVal - data.metricFrom) / Math.max(1, data.metricTo - data.metricFrom)) * 100)
  );
  const coreScale = interpolate(pct, [0, 100], [0.58, 1.36]);
  const dashOffset = -(frame * 2.4);
  const pulse = 1 + Math.sin(frame * 0.28) * 0.08;
  const activeCallout = pickActiveCallout(data.calloutStages, absMs);

  return (
    <AbsoluteFill style={{ opacity: exitOpacity }}>
      <AbsoluteFill
        style={{
          padding: '210px 64px 235px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          scale: `${interpolate(enter, [0, 1], [0.94, 1])}`,
          opacity: interpolate(enter, [0, 0.25], [0, 1], {
            extrapolateRight: 'clamp',
          }),
        }}
      >
        {/* TOP HEADER + SEQUENTIAL PILL TAGS */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 22,
          }}
        >
          <div
            style={{
              fontFamily: theme.displayFont,
              fontWeight: 900,
              fontSize: 54,
              letterSpacing: '-0.01em',
              color: theme.inkPrimary,
              textTransform: 'uppercase',
              textAlign: 'center',
            }}
          >
            {data.headerPrefix}{' '}
            <span style={{ color: theme.accentBright }}>{data.headerHighlight}</span>
          </div>

          <div
            style={{
              display: 'flex',
              gap: 18,
              minHeight: 62,
              alignItems: 'center',
              justifyContent: 'center',
              flexWrap: 'wrap',
            }}
          >
            {data.tags.map((tag, idx) => {
              const appearFrame = Math.max(
                0,
                Math.round(((tag.appearMs - sceneStartMs) / 1000) * fps)
              );
              if (frame < appearFrame) return null;
              const p = spring({
                fps,
                frame: Math.max(0, frame - appearFrame),
                config: BOUNCE_SPRING,
              });
              const isDanger = tag.tone === 'danger';
              return (
                <div
                  key={idx}
                  style={{
                    padding: '12px 28px',
                    borderRadius: 999,
                    backgroundColor: isDanger
                      ? 'rgba(239, 68, 68, 0.18)'
                      : theme.pillBg,
                    border: isDanger
                      ? '2px solid rgba(248, 113, 113, 0.72)'
                      : `2px solid ${theme.pillBorder}`,
                    fontFamily: theme.displayFont,
                    fontWeight: 800,
                    fontSize: 28,
                    color: resolveToneColor(tag.tone ?? 'accent', theme),
                    letterSpacing: '0.06em',
                    textTransform: 'uppercase',
                    scale: `${interpolate(p, [0, 1], [0.65, 1])}`,
                    opacity: interpolate(p, [0, 0.3], [0, 1], {
                      extrapolateRight: 'clamp',
                    }),
                  }}
                >
                  {tag.text}
                </div>
              );
            })}
          </div>
        </div>

        {/* CENTERPIECE CROSS-SECTION ESCALATION */}
        <div
          style={{
            width: '92%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
          }}
        >
          {/* Surface node */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 18,
              padding: '18px 36px',
              borderRadius: 24,
              backgroundColor: theme.cardBg,
              boxShadow: '0 14px 36px rgba(0,0,0,0.38)',
            }}
          >
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: '50%',
                backgroundColor: theme.positive,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontFamily: theme.displayFont,
                fontWeight: 900,
                fontSize: 28,
                color: '#062016',
              }}
            >
              ✓
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span
                style={{
                  fontFamily: theme.bodyFont,
                  fontWeight: 700,
                  fontSize: 20,
                  color: theme.cardSubtle,
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                }}
              >
                {data.surfaceLabel}
              </span>
              <span
                style={{
                  fontFamily: theme.displayFont,
                  fontWeight: 900,
                  fontSize: 30,
                  color: theme.cardInk,
                  textTransform: 'uppercase',
                }}
              >
                {data.surfaceTitle}
              </span>
            </div>
          </div>

          <svg width="80" height="82" viewBox="0 0 80 82">
            <line
              x1="40"
              y1="4"
              x2="40"
              y2="66"
              stroke={theme.dangerBright}
              strokeWidth="5"
              strokeDasharray="10 10"
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
            />
            <polygon points="40,78 28,60 52,60" fill={theme.dangerBright} />
          </svg>

          {/* Deep chamber + escalation meter */}
          <div
            style={{
              width: '100%',
              padding: '36px 38px',
              borderRadius: 34,
              backgroundColor: theme.surfaceBg,
              border: '2.5px solid rgba(248, 113, 113, 0.45)',
              boxShadow: '0 22px 54px rgba(0,0,0,0.52)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 32,
            }}
          >
            <svg width="240" height="240" viewBox="0 0 240 240">
              <defs>
                <radialGradient id="depthCoreGrad" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#FECDD3" />
                  <stop offset="45%" stopColor={theme.danger} />
                  <stop offset="100%" stopColor="#7F1D1D" stopOpacity="0" />
                </radialGradient>
              </defs>
              <circle
                cx="120"
                cy="120"
                r="102"
                fill="rgba(239,68,68,0.08)"
                stroke="rgba(248,113,113,0.32)"
                strokeWidth="2.5"
                strokeDasharray="8 8"
              />
              <circle
                cx="120"
                cy="120"
                r={70 * coreScale * pulse}
                fill="url(#depthCoreGrad)"
              />
              {[0, 1.05, 2.1, 3.15, 4.2, 5.25].map((a, i) => {
                const dist = 30 + (pct / 100) * 58;
                const x = 120 + Math.cos(a + frame * 0.03) * dist;
                const y = 120 + Math.sin(a + frame * 0.03) * dist;
                return (
                  <circle
                    key={i}
                    cx={x}
                    cy={y}
                    r={6 + (i % 3) * 3}
                    fill="#FECDD3"
                    opacity="0.88"
                  />
                );
              })}
              <text
                x="120"
                y="131"
                textAnchor="middle"
                fill="#FFFFFF"
                fontFamily={theme.displayFont}
                fontWeight="900"
                fontSize="40"
              >
                !
              </text>
            </svg>

            <div
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                gap: 16,
              }}
            >
              <span
                style={{
                  fontFamily: theme.bodyFont,
                  fontWeight: 700,
                  fontSize: 22,
                  letterSpacing: '0.12em',
                  color: theme.dangerBright,
                  textTransform: 'uppercase',
                }}
              >
                {data.depthLabel}
              </span>

              <div
                style={{
                  fontFamily: theme.monoFont,
                  fontWeight: 700,
                  fontSize: 96,
                  lineHeight: 0.95,
                  fontVariantNumeric: 'tabular-nums',
                  color: pct >= 70 ? theme.dangerBright : theme.warning,
                }}
              >
                {metricVal}
                {data.metricSuffix ?? '%'}
              </div>

              <div
                style={{
                  width: '100%',
                  height: 18,
                  borderRadius: 999,
                  backgroundColor: 'rgba(255,255,255,0.12)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${pct}%`,
                    height: '100%',
                    borderRadius: 999,
                    background: `linear-gradient(90deg, ${theme.warning} 0%, ${theme.accent} 55%, ${theme.danger} 100%)`,
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* BOTTOM CALLOUT CARD */}
        <div
          style={{
            width: '92%',
            padding: '28px 34px',
            borderRadius: 26,
            backgroundColor: theme.surfaceBg,
            border: `2px solid ${theme.surfaceBorder}`,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 10,
            textAlign: 'center',
          }}
        >
          <span
            style={{
              fontFamily: theme.bodyFont,
              fontWeight: 700,
              fontSize: 22,
              letterSpacing: '0.14em',
              color: theme.inkMuted,
              textTransform: 'uppercase',
            }}
          >
            {data.calloutLabel}
          </span>
          {activeCallout && (
            <div
              style={{
                fontFamily: theme.displayFont,
                fontWeight: 900,
                fontSize: 40,
                lineHeight: 1.15,
                color: theme.inkPrimary,
                textTransform: 'uppercase',
              }}
            >
              {activeCallout.prefix ? `${activeCallout.prefix} ` : ''}
              <span
                style={{
                  color: resolveToneColor(activeCallout.tone ?? 'accent', theme),
                }}
              >
                {activeCallout.highlight}
              </span>
              {activeCallout.suffix ? ` ${activeCallout.suffix}` : ''}
            </div>
          )}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const MetricCounterView: React.FC<{
  data: MetricCounterData;
  sceneStartMs: number;
  durationInFrames: number;
  theme: HybridThemePalette;
}> = ({ data, sceneStartMs, durationInFrames, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const absMs = sceneStartMs + (frame / fps) * 1000;
  const enter = spring({ fps, frame, config: SMOOTH_SPRING });
  const exitOpacity = interpolate(
    frame,
    [Math.max(0, durationInFrames - 6), durationInFrames],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  const val = Math.round(
    interpolate(
      frame,
      [10, Math.max(20, durationInFrames - 24)],
      [data.valueFrom, data.valueTo],
      {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.bezier(0.22, 1, 0.36, 1),
      }
    )
  );
  const switched = absMs >= data.switchAtMs;
  const isDanger = switched && data.direction === 'down';

  return (
    <AbsoluteFill style={{ opacity: exitOpacity }}>
      <AbsoluteFill
        style={{
          padding: '220px 64px 240px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          scale: `${interpolate(enter, [0, 1], [0.94, 1])}`,
        }}
      >
        <div style={{ textAlign: 'center' }}>
          <div
            style={{
              fontFamily: theme.bodyFont,
              fontWeight: 700,
              fontSize: 30,
              letterSpacing: '0.14em',
              color: theme.inkMuted,
              textTransform: 'uppercase',
            }}
          >
            {data.eyebrow}
          </div>
          <div
            style={{
              marginTop: 8,
              fontFamily: theme.displayFont,
              fontWeight: 900,
              fontSize: 62,
              color: theme.inkPrimary,
              textTransform: 'uppercase',
            }}
          >
            {data.titlePrefix}{' '}
            <span style={{ color: theme.accentBright }}>{data.titleHighlight}</span>
          </div>
        </div>

        <div
          style={{
            padding: '54px 64px',
            borderRadius: 40,
            backgroundColor: theme.surfaceBg,
            border: `2.5px solid ${theme.surfaceBorder}`,
            boxShadow: '0 24px 60px rgba(0,0,0,0.48)',
            textAlign: 'center',
          }}
        >
          <div
            style={{
              fontFamily: theme.monoFont,
              fontWeight: 700,
              fontSize: 126,
              lineHeight: 1,
              fontVariantNumeric: 'tabular-nums',
              color: isDanger ? theme.dangerBright : theme.accentBright,
            }}
          >
            {data.prefix ?? ''}
            {val}
            {data.suffix ?? ''}
          </div>
        </div>

        <div
          style={{
            width: '92%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 24,
          }}
        >
          <div
            style={{
              width: '100%',
              backgroundColor: theme.cardBg,
              borderRadius: 28,
              padding: '26px 34px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div>
              <div
                style={{
                  fontFamily: theme.bodyFont,
                  fontWeight: 700,
                  fontSize: 20,
                  color: theme.cardSubtle,
                  letterSpacing: '0.1em',
                }}
              >
                {data.statusLabel}
              </div>
              <div
                style={{
                  fontFamily: theme.displayFont,
                  fontWeight: 900,
                  fontSize: 30,
                  color: theme.cardInk,
                }}
              >
                {switched ? data.statusAfter : data.statusBefore}
              </div>
            </div>
            <div
              style={{
                fontFamily: theme.monoFont,
                fontWeight: 700,
                fontSize: 38,
                color: isDanger ? '#DC2626' : theme.accentDeep,
              }}
            >
              {data.prefix ?? ''}
              {val}
              {data.suffix ?? ''}
            </div>
          </div>

          <div
            style={{
              fontFamily: theme.displayFont,
              fontWeight: 900,
              fontSize: 40,
              color: theme.inkPrimary,
              textTransform: 'uppercase',
              textAlign: 'center',
            }}
          >
            {data.bottomCaption}
          </div>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const ProcessCycleView: React.FC<{
  data: ProcessCycleData;
  sceneStartMs: number;
  durationInFrames: number;
  theme: HybridThemePalette;
}> = ({ data, sceneStartMs, durationInFrames, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const absMs = sceneStartMs + (frame / fps) * 1000;
  const enter = spring({ fps, frame, config: SMOOTH_SPRING });
  const exitOpacity = interpolate(
    frame,
    [Math.max(0, durationInFrames - 6), durationInFrames],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );
  const activeCallout = pickActiveCallout(data.calloutStages, absMs);

  return (
    <AbsoluteFill style={{ opacity: exitOpacity }}>
      <AbsoluteFill
        style={{
          padding: '215px 64px 235px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          scale: `${interpolate(enter, [0, 1], [0.94, 1])}`,
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 20,
          }}
        >
          <div
            style={{
              fontFamily: theme.displayFont,
              fontWeight: 900,
              fontSize: 54,
              color: theme.inkPrimary,
              textTransform: 'uppercase',
              textAlign: 'center',
            }}
          >
            {data.headerPrefix}{' '}
            <span style={{ color: theme.accentBright }}>{data.headerHighlight}</span>
          </div>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', justifyContent: 'center' }}>
            {data.tags.map((t, i) => {
              const f0 = Math.max(0, Math.round(((t.appearMs - sceneStartMs) / 1000) * fps));
              if (frame < f0) return null;
              const p = spring({ fps, frame: frame - f0, config: BOUNCE_SPRING });
              return (
                <div
                  key={i}
                  style={{
                    padding: '10px 24px',
                    borderRadius: 999,
                    backgroundColor: theme.pillBg,
                    border: `2px solid ${theme.pillBorder}`,
                    fontFamily: theme.displayFont,
                    fontWeight: 800,
                    fontSize: 26,
                    color: resolveToneColor(t.tone ?? 'accent', theme),
                    scale: `${interpolate(p, [0, 1], [0.7, 1])}`,
                  }}
                >
                  {t.text}
                </div>
              );
            })}
          </div>
        </div>

        <div
          style={{
            width: '92%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 18,
          }}
        >
          {data.steps.map((step, i) => {
            const f0 = Math.max(0, Math.round(((step.appearMs - sceneStartMs) / 1000) * fps));
            const p = spring({
              fps,
              frame: Math.max(0, frame - f0),
              config: BOUNCE_SPRING,
            });
            return (
              <React.Fragment key={i}>
                <div
                  style={{
                    width: '100%',
                    padding: '24px 32px',
                    borderRadius: 26,
                    backgroundColor: theme.cardBg,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 22,
                    opacity: frame >= f0 ? 1 : 0.2,
                    scale: `${frame >= f0 ? interpolate(p, [0, 1], [0.85, 1]) : 0.92}`,
                  }}
                >
                  <div
                    style={{
                      width: 58,
                      height: 58,
                      borderRadius: 18,
                      backgroundColor: theme.accent,
                      color: theme.accentInk,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontFamily: theme.monoFont,
                      fontWeight: 700,
                      fontSize: 28,
                      flexShrink: 0,
                    }}
                  >
                    {step.badge}
                  </div>
                  <div
                    style={{
                      fontFamily: theme.displayFont,
                      fontWeight: 900,
                      fontSize: 34,
                      color: theme.cardInk,
                      textTransform: 'uppercase',
                    }}
                  >
                    {step.label}
                  </div>
                </div>
                {i < data.steps.length - 1 && (
                  <div
                    style={{
                      width: 4,
                      height: 30,
                      borderLeft: `4px dashed ${theme.accentBright}`,
                    }}
                  />
                )}
              </React.Fragment>
            );
          })}
        </div>

        <div
          style={{
            width: '92%',
            padding: '26px 32px',
            borderRadius: 24,
            backgroundColor: theme.surfaceBg,
            border: `2px solid ${theme.surfaceBorder}`,
            textAlign: 'center',
          }}
        >
          <div
            style={{
              fontFamily: theme.bodyFont,
              fontWeight: 700,
              fontSize: 22,
              letterSpacing: '0.12em',
              color: theme.inkMuted,
            }}
          >
            {data.calloutLabel}
          </div>
          {activeCallout && (
            <div
              style={{
                marginTop: 8,
                fontFamily: theme.displayFont,
                fontWeight: 900,
                fontSize: 38,
                color: theme.inkPrimary,
                textTransform: 'uppercase',
              }}
            >
              {activeCallout.prefix ? `${activeCallout.prefix} ` : ''}
              <span
                style={{ color: resolveToneColor(activeCallout.tone ?? 'accent', theme) }}
              >
                {activeCallout.highlight}
              </span>
            </div>
          )}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const PillStackView: React.FC<{
  data: PillStackData;
  sceneStartMs: number;
  durationInFrames: number;
  theme: HybridThemePalette;
}> = ({ data, sceneStartMs, durationInFrames, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({ fps, frame, config: SMOOTH_SPRING });
  const exitOpacity = interpolate(
    frame,
    [Math.max(0, durationInFrames - 6), durationInFrames],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  return (
    <AbsoluteFill style={{ opacity: exitOpacity }}>
      <AbsoluteFill
        style={{
          padding: '220px 64px 240px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          scale: `${interpolate(enter, [0, 1], [0.94, 1])}`,
        }}
      >
        <div style={{ textAlign: 'center' }}>
          <div
            style={{
              fontFamily: theme.bodyFont,
              fontWeight: 700,
              fontSize: 28,
              letterSpacing: '0.14em',
              color: theme.inkMuted,
              textTransform: 'uppercase',
            }}
          >
            {data.eyebrow}
          </div>
          <div
            style={{
              marginTop: 8,
              fontFamily: theme.displayFont,
              fontWeight: 900,
              fontSize: 60,
              color: theme.inkPrimary,
              textTransform: 'uppercase',
            }}
          >
            {data.titlePrefix}{' '}
            <span style={{ color: theme.accentBright }}>{data.titleHighlight}</span>
          </div>
        </div>

        <div
          style={{
            width: '92%',
            display: 'flex',
            flexDirection: 'column',
            gap: 22,
          }}
        >
          {data.items.map((item, idx) => {
            const f0 = Math.max(
              0,
              Math.round(((item.appearMs - sceneStartMs) / 1000) * fps)
            );
            if (frame < f0) return null;
            const p = spring({ fps, frame: frame - f0, config: BOUNCE_SPRING });
            return (
              <div
                key={idx}
                style={{
                  padding: '28px 34px',
                  borderRadius: 28,
                  backgroundColor: theme.surfaceBg,
                  border: `2px solid ${theme.surfaceBorder}`,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 22,
                  scale: `${interpolate(p, [0, 1], [0.84, 1])}`,
                  opacity: interpolate(p, [0, 0.3], [0, 1], {
                    extrapolateRight: 'clamp',
                  }),
                }}
              >
                <span
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: '50%',
                    backgroundColor: resolveToneColor(item.tone ?? 'accent', theme),
                    flexShrink: 0,
                  }}
                />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div
                    style={{
                      fontFamily: theme.displayFont,
                      fontWeight: 900,
                      fontSize: 36,
                      color: theme.inkPrimary,
                      textTransform: 'uppercase',
                    }}
                  >
                    {item.label}
                  </div>
                  {item.detail && (
                    <div
                      style={{
                        fontFamily: theme.bodyFont,
                        fontWeight: 600,
                        fontSize: 24,
                        color: theme.inkMuted,
                      }}
                    >
                      {item.detail}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div style={{ height: 24 }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

export const ExplainerSceneRenderer: React.FC<{
  payload: ExplainerPayload;
  sceneStartMs: number;
  durationInFrames: number;
  theme: HybridThemePalette;
}> = ({ payload, sceneStartMs, durationInFrames, theme }) => {
  switch (payload.archetype) {
    case 'metaphor_stage':
      return (
        <MetaphorStageView
          data={payload}
          sceneStartMs={sceneStartMs}
          durationInFrames={durationInFrames}
          theme={theme}
        />
      );
    case 'surface_vs_depth':
      return (
        <SurfaceVsDepthView
          data={payload}
          sceneStartMs={sceneStartMs}
          durationInFrames={durationInFrames}
          theme={theme}
        />
      );
    case 'metric_counter':
      return (
        <MetricCounterView
          data={payload}
          sceneStartMs={sceneStartMs}
          durationInFrames={durationInFrames}
          theme={theme}
        />
      );
    case 'process_cycle':
      return (
        <ProcessCycleView
          data={payload}
          sceneStartMs={sceneStartMs}
          durationInFrames={durationInFrames}
          theme={theme}
        />
      );
    case 'pill_stack':
      return (
        <PillStackView
          data={payload}
          sceneStartMs={sceneStartMs}
          durationInFrames={durationInFrames}
          theme={theme}
        />
      );
  }
};
