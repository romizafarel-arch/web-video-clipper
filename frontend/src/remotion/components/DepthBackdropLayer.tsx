import React from 'react';
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { MotionThemePalette } from '../themes';
import type { DepthBackdropCue } from '../types';

/**
 * Giant editorial typography & graphic accents rendered BEHIND the foreground person cutout
 * (Layer 2: sits between Background Video and Alpha-Masked Speaker).
 */
export const DepthBackdropLayer: React.FC<{
  cue: DepthBackdropCue;
  beatStartMs: number;
  beatEndMs: number;
  theme: MotionThemePalette;
  audioLevel: number;
}> = ({ cue, beatStartMs, beatEndMs, theme, audioLevel }) => {
  const frame = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  const widthScale = width / 1080;
  const nowMs = (frame / fps) * 1000;
  const startFrame = Math.round((beatStartMs / 1000) * fps);
  const localFrame = Math.max(0, frame - startFrame);

  const enter = spring({
    frame: localFrame,
    fps,
    config: { damping: 16, stiffness: 150, mass: 0.9 },
  });

  const exitProgress = interpolate(
    nowMs,
    [Math.max(beatStartMs, beatEndMs - 260), beatEndMs],
    [0, 1],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.bezier(0.4, 0, 1, 1),
    }
  );

  const opacity = Math.min(1, enter * 1.2) * (1 - exitProgress);
  const color = cue.color || theme.accent;
  const yPercent = cue.yPercent ?? 26;
  const audioPulse = 1 + audioLevel * 0.045;
  const driftY = interpolate(nowMs, [beatStartMs, beatEndMs], [18, -14], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const enterScale = interpolate(enter, [0, 1], [1.22, 1]);
  const fontSize = Math.round(
    (cue.text.length >= 8 ? 168 : cue.text.length >= 6 ? 204 : 240) * widthScale
  );

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        paddingTop: `${yPercent}%`,
        pointerEvents: 'none',
        perspective: 1100,
        opacity,
      }}
    >
      {/* Optional radiating audio-reactive pulse rings behind subject */}
      {cue.style === 'pulse_rings' ? (
        <div
          style={{
            position: 'absolute',
            top: `${yPercent + 6}%`,
            left: '50%',
            translate: '-50% -50%',
            width: Math.round(760 * widthScale),
            height: Math.round(760 * widthScale),
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {[0, 1, 2].map((ring) => {
            const phase = ((localFrame / (fps * 1.6)) + ring / 3) % 1;
            const ringScale = 0.45 + phase * 0.95 + audioLevel * 0.08;
            const ringOpacity = (1 - phase) * 0.48;
            return (
              <div
                key={ring}
                style={{
                  position: 'absolute',
                  width: '100%',
                  height: '100%',
                  borderRadius: '50%',
                  border: `${Math.max(2, Math.round(4 * widthScale))}px solid ${color}`,
                  scale: `${ringScale}`,
                  opacity: ringOpacity,
                }}
              />
            );
          })}
        </div>
      ) : null}

      {/* Optional torn editorial kraft-paper strip spanning behind shoulders */}
      {cue.style === 'torn_paper' ? (
        <div
          style={{
            position: 'absolute',
            top: `${Math.max(4, yPercent - 4)}%`,
            left: '-6%',
            width: '112%',
            height: Math.round(360 * widthScale),
            rotate: '-2.5deg',
            scale: `${interpolate(enter, [0, 1], [0.85, 1])}`,
            opacity: 0.94,
            clipPath:
              'polygon(0% 10%, 4% 4%, 11% 12%, 19% 3%, 27% 11%, 36% 4%, 45% 10%, 54% 2%, 63% 11%, 72% 4%, 81% 12%, 90% 3%, 100% 9%, 100% 91%, 92% 97%, 83% 89%, 74% 96%, 65% 90%, 55% 98%, 46% 89%, 37% 96%, 28% 90%, 18% 97%, 9% 90%, 0% 95%)',
            background:
              'linear-gradient(135deg, #FDE68A 0%, #F59E0B 55%, #D97706 100%)',
            boxShadow: '0 24px 60px rgba(0, 0, 0, 0.55)',
          }}
        />
      ) : null}

      {/* Giant 3D Behind-Head Display Typography */}
      <div
        style={{
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          transform: `translate3d(0px, ${driftY * widthScale}px, 0px) rotateX(${interpolate(enter, [0, 1], [18, 0]).toFixed(1)}deg) scale(${(enterScale * audioPulse).toFixed(4)})`,
        }}
      >
        <span
          style={{
            fontFamily: cue.style === 'ghost_outline' ? theme.bodyFont : theme.displayFont,
            fontSize,
            fontWeight: cue.style === 'ghost_outline' ? 800 : 900,
            lineHeight: 0.88,
            letterSpacing: '-0.045em',
            textTransform: 'uppercase',
            whiteSpace: 'nowrap',
            color:
              cue.style === 'ghost_outline'
                ? 'transparent'
                : cue.style === 'torn_paper'
                  ? theme.inkDark
                  : color,
            WebkitTextStroke:
              cue.style === 'ghost_outline'
                ? `${Math.round(4 * widthScale)}px ${color}`
                : undefined,
            opacity: cue.style === 'ghost_outline' ? 0.88 : 0.95,
            textShadow:
              cue.style === 'torn_paper' || cue.style === 'ghost_outline'
                ? 'none'
                : '0 24px 64px rgba(0, 0, 0, 0.55)',
          }}
        >
          {cue.text}
        </span>

        {cue.subtext ? (
          <span
            style={{
              marginTop: Math.round(8 * widthScale),
              fontFamily: theme.bodyFont,
              fontSize: Math.round(fontSize * 0.46),
              fontWeight: 800,
              lineHeight: 0.94,
              letterSpacing: '0.14em',
              textTransform: 'uppercase',
              color:
                cue.style === 'torn_paper'
                  ? 'rgba(9, 9, 14, 0.68)'
                  : 'rgba(255, 255, 255, 0.45)',
            }}
          >
            {cue.subtext}
          </span>
        ) : null}
      </div>
    </div>
  );
};
