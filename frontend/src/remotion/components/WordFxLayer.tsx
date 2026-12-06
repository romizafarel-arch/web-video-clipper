import React from 'react';
import { Easing, Img, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { MotionThemePalette } from '../themes';
import type { WordFx, WordFxIcon } from '../types';

const InlineGlyph: React.FC<{ icon: WordFxIcon; color: string; size: number }> = ({
  icon,
  color,
  size,
}) => {
  const sw = 2.6;
  switch (icon) {
    case 'alert':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <path d="M12 3L21 19H3L12 3Z" stroke={color} strokeWidth={sw} strokeLinejoin="round" />
          <path d="M12 9.2V13.6" stroke={color} strokeWidth={sw} strokeLinecap="round" />
          <circle cx="12" cy="16.6" r="1.2" fill={color} />
        </svg>
      );
    case 'flame':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <path
            d="M12 2.5C14.8 6 18 8.7 18 13.2C18 16.9 15.3 20 12 20C8.7 20 6 16.9 6 13.2C6 10.6 7.4 8.5 9 6.8C9 8.4 9.8 9.4 10.6 9.8C10.5 7.1 11.2 4.6 12 2.5Z"
            stroke={color}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'check':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <path
            d="M4.5 12.5L9.5 17.5L19.5 6.5"
            stroke={color}
            strokeWidth={sw + 0.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'cross':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <path
            d="M6 6L18 18M18 6L6 18"
            stroke={color}
            strokeWidth={sw + 0.4}
            strokeLinecap="round"
          />
        </svg>
      );
    case 'arrow_up':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <path
            d="M12 19V5M12 5L6 11M12 5L18 11"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'arrow_down':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <path
            d="M12 5V19M12 19L6 13M12 19L18 13"
            stroke={color}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'bolt':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <path
            d="M13 2L4.5 13.5H12L11 22L19.5 10.5H12L13 2Z"
            fill={color}
          />
        </svg>
      );
    case 'heart':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none">
          <path
            d="M12 20C12 20 4 14.8 4 9.2C4 6.6 6 4.6 8.5 4.6C10.1 4.6 11.4 5.4 12 6.6C12.6 5.4 13.9 4.6 15.5 4.6C18 4.6 20 6.6 20 9.2C20 14.8 12 20 12 20Z"
            stroke={color}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
        </svg>
      );
  }
};

export interface WordFxLayerProps {
  fx: WordFx;
  wordStartFrame: number;
  theme: MotionThemePalette;
  fontSize: number;
  children: React.ReactNode;
}

export const WordFxLayer: React.FC<WordFxLayerProps> = ({
  fx,
  wordStartFrame,
  theme,
  fontSize,
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const localFrame = Math.max(0, frame - wordStartFrame);
  const fxColor = fx.color || theme.accent;

  if (fx.type === 'none') {
    return <>{children}</>;
  }

  if (fx.type === 'highlight_swipe') {
    const wipe = interpolate(localFrame, [0, Math.round(fps * 0.28)], [0, 100], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.bezier(0.16, 1, 0.3, 1),
    });

    return (
      <span
        style={{
          position: 'relative',
          display: 'inline-flex',
          alignItems: 'center',
          padding: `${Math.round(fontSize * 0.06)}px ${Math.round(fontSize * 0.2)}px`,
          margin: `0 ${Math.round(fontSize * 0.04)}px`,
        }}
      >
        <span
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: fxColor,
            borderRadius: Math.round(fontSize * 0.14),
            clipPath: `inset(0 ${100 - wipe}% 0 0)`,
            rotate: '-1.2deg',
            boxShadow: `0 10px 28px rgba(0, 0, 0, 0.38)`,
          }}
        />
        <span style={{ position: 'relative', zIndex: 1 }}>{children}</span>
      </span>
    );
  }

  if (fx.type === 'tape_strip') {
    const snap = spring({
      frame: localFrame,
      fps,
      config: { damping: 12, stiffness: 220, mass: 0.65 },
    });
    const tapeScale = interpolate(snap, [0, 1], [1.28, 1]);
    const tapeRot = interpolate(snap, [0, 1], [-8, -2.4]);
    const padX = Math.round(fontSize * 0.36);
    const padY = Math.round(fontSize * 0.12);

    return (
      <span
        style={{
          position: 'relative',
          display: 'inline-flex',
          alignItems: 'center',
          padding: `${padY}px ${padX}px`,
          margin: `0 ${Math.round(fontSize * 0.08)}px`,
          scale: `${tapeScale}`,
          rotate: `${tapeRot}deg`,
        }}
      >
        <span
          style={{
            position: 'absolute',
            inset: 0,
            background: fx.color || theme.tapeBg,
            border: `3px solid ${theme.tapeBorder}`,
            borderRadius: Math.round(fontSize * 0.18),
            boxShadow: '0 14px 36px rgba(0, 0, 0, 0.55)',
          }}
        />
        {/* Subtle left & right bandage perforation dots */}
        <svg
          style={{
            position: 'absolute',
            left: Math.round(fontSize * 0.1),
            top: '50%',
            translate: '0 -50%',
            opacity: 0.45,
          }}
          width={Math.round(fontSize * 0.18)}
          height={Math.round(fontSize * 0.42)}
          viewBox="0 0 12 28"
        >
          <circle cx="4" cy="6" r="2.1" fill={theme.tapeBorder} />
          <circle cx="4" cy="14" r="2.1" fill={theme.tapeBorder} />
          <circle cx="4" cy="22" r="2.1" fill={theme.tapeBorder} />
        </svg>
        <svg
          style={{
            position: 'absolute',
            right: Math.round(fontSize * 0.1),
            top: '50%',
            translate: '0 -50%',
            opacity: 0.45,
          }}
          width={Math.round(fontSize * 0.18)}
          height={Math.round(fontSize * 0.42)}
          viewBox="0 0 12 28"
        >
          <circle cx="8" cy="6" r="2.1" fill={theme.tapeBorder} />
          <circle cx="8" cy="14" r="2.1" fill={theme.tapeBorder} />
          <circle cx="8" cy="22" r="2.1" fill={theme.tapeBorder} />
        </svg>
        <span style={{ position: 'relative', zIndex: 1 }}>{children}</span>
      </span>
    );
  }

  if (fx.type === 'strikethrough') {
    const slashProgress = interpolate(
      localFrame,
      [Math.round(fps * 0.08), Math.round(fps * 0.38)],
      [0, 1],
      {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.bezier(0.22, 1, 0.36, 1),
      }
    );
    const strikeColor = fx.color || theme.danger;

    return (
      <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
        <span style={{ opacity: interpolate(slashProgress, [0, 1], [1, 0.72]) }}>{children}</span>
        <svg
          preserveAspectRatio="none"
          viewBox="0 0 100 20"
          style={{
            position: 'absolute',
            left: '-4%',
            right: '-4%',
            top: '50%',
            width: '108%',
            height: Math.max(12, Math.round(fontSize * 0.24)),
            translate: '0 -50%',
            pointerEvents: 'none',
            overflow: 'visible',
          }}
        >
          <path
            d="M 2 14 Q 48 6 98 10"
            fill="none"
            stroke={strikeColor}
            strokeWidth="6"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray="100"
            strokeDashoffset={100 * (1 - slashProgress)}
          />
        </svg>
      </span>
    );
  }

  if (fx.type === 'underline_draw') {
    const drawProgress = interpolate(
      localFrame,
      [Math.round(fps * 0.04), Math.round(fps * 0.34)],
      [0, 1],
      {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
        easing: Easing.bezier(0.16, 1, 0.3, 1),
      }
    );

    return (
      <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
        {children}
        <svg
          preserveAspectRatio="none"
          viewBox="0 0 100 14"
          style={{
            position: 'absolute',
            left: '-2%',
            bottom: -Math.round(fontSize * 0.1),
            width: '104%',
            height: Math.max(10, Math.round(fontSize * 0.18)),
            pointerEvents: 'none',
            overflow: 'visible',
          }}
        >
          <path
            d="M 2 9 Q 52 2 98 8"
            fill="none"
            stroke={fxColor}
            strokeWidth="5.5"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray="100"
            strokeDashoffset={100 * (1 - drawProgress)}
          />
        </svg>
      </span>
    );
  }

  if (fx.type === 'inline_icon') {
    const pop = spring({
      frame: localFrame,
      fps,
      config: { damping: 12, stiffness: 240, mass: 0.6 },
    });
    const iconSize = Math.round(fontSize * 0.56);

    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: Math.round(fontSize * 0.16) }}>
        {children}
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: Math.round(iconSize * 1.35),
            height: Math.round(iconSize * 1.35),
            borderRadius: 999,
            backgroundColor: 'rgba(9, 9, 14, 0.80)',
            border: `2.5px solid ${fxColor}`,
            scale: `${interpolate(pop, [0, 1], [0.2, 1])}`,
            opacity: pop,
            boxShadow: '0 8px 22px rgba(0,0,0,0.45)',
          }}
        >
          <InlineGlyph icon={fx.icon || 'alert'} color={fxColor} size={iconSize} />
        </span>
      </span>
    );
  }

  if (fx.type === 'inline_stat') {
    const pop = spring({
      frame: localFrame,
      fps,
      config: { damping: 14, stiffness: 230, mass: 0.6 },
    });

    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: Math.round(fontSize * 0.16) }}>
        {children}
        {fx.statValue ? (
          <span
            style={{
              fontFamily: theme.monoFont,
              fontSize: Math.round(fontSize * 0.42),
              fontWeight: 700,
              lineHeight: 1,
              color: theme.inkDark,
              backgroundColor: fxColor,
              padding: `${Math.round(fontSize * 0.1)}px ${Math.round(fontSize * 0.18)}px`,
              borderRadius: Math.round(fontSize * 0.12),
              scale: `${interpolate(pop, [0, 1], [0.4, 1])}`,
              opacity: pop,
              boxShadow: '0 8px 20px rgba(0,0,0,0.45)',
            }}
          >
            {fx.statValue}
          </span>
        ) : null}
      </span>
    );
  }

  if (fx.type === 'inline_image' && fx.imageUrl) {
    const pop = spring({
      frame: localFrame,
      fps,
      config: { damping: 14, stiffness: 190, mass: 0.7 },
    });
    const imgSize = Math.round(fontSize * 1.85);

    return (
      <span
        style={{
          position: 'relative',
          display: 'inline-flex',
          flexDirection: 'column',
          alignItems: 'center',
        }}
      >
        <span
          style={{
            position: 'absolute',
            bottom: '108%',
            width: imgSize,
            height: imgSize,
            borderRadius: 18,
            overflow: 'hidden',
            border: `2.5px solid ${fxColor}`,
            boxShadow: '0 16px 40px rgba(0,0,0,0.55)',
            scale: `${interpolate(pop, [0, 1], [0.65, 1])}`,
            opacity: pop,
          }}
        >
          <Img
            src={fx.imageUrl}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        </span>
        {children}
      </span>
    );
  }

  return <>{children}</>;
};
