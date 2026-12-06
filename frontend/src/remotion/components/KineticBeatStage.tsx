import React, { useMemo } from 'react';
import { Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import type { MotionThemePalette } from '../themes';
import type { KineticBeat, KineticWord } from '../types';
import { WordFxLayer } from './WordFxLayer';

function groupWordsIntoLines(words: KineticWord[]): KineticWord[][] {
  const lines: KineticWord[][] = [];
  let current: KineticWord[] = [];
  for (const word of words) {
    if (word.lineBreakBefore && current.length > 0) {
      lines.push(current);
      current = [word];
    } else {
      current.push(word);
    }
  }
  if (current.length > 0) {
    lines.push(current);
  }
  return lines;
}

const KineticWordToken: React.FC<{
  word: KineticWord;
  beatMode: KineticBeat['mode'];
  theme: MotionThemePalette;
  widthScale: number;
  audioLevel: number;
}> = ({ word, beatMode, theme, widthScale, audioLevel }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentMs = (frame / fps) * 1000;

  if (currentMs < word.startMs - 25) {
    return null;
  }

  const startFrame = Math.round((word.startMs / 1000) * fps);
  const localFrame = Math.max(0, frame - startFrame);

  const reveal = spring({
    frame: localFrame,
    fps,
    config: { damping: 14, stiffness: 260, mass: 0.55 },
  });

  const isSpokenNow = currentMs >= word.startMs && currentMs <= word.endMs + 160;
  const isClimax = beatMode === 'climax';

  const baseSize = isClimax
    ? word.role === 'hero'
      ? 110
      : word.role === 'serif_italic'
        ? 88
        : word.role === 'muted'
          ? 44
          : 58
    : word.role === 'hero'
      ? 82
      : word.role === 'serif_italic'
        ? 76
        : word.role === 'muted'
          ? 44
          : 54;

  const lengthFactor =
    word.text.length >= 13 ? 0.74 : word.text.length >= 10 ? 0.86 : 1;
  const fontSize = Math.round(baseSize * lengthFactor * widthScale);

  const hasDarkInkBackground =
    word.fx?.type === 'highlight_swipe' || word.fx?.type === 'tape_strip';

  const textColor = hasDarkInkBackground
    ? theme.inkDark
    : word.fx?.color && word.fx.type !== 'underline_draw' && word.fx.type !== 'strikethrough'
      ? word.fx.color
      : word.role === 'hero'
        ? theme.accent
        : word.role === 'serif_italic'
          ? theme.inkPrimary
          : word.role === 'muted'
            ? theme.inkMuted
            : theme.inkPrimary;

  const fontFamily =
    word.role === 'serif_italic'
      ? theme.serifItalicFont
      : word.role === 'hero'
        ? theme.displayFont
        : theme.bodyFont;

  const fontWeight =
    word.role === 'serif_italic'
      ? 400
      : word.role === 'hero'
        ? 900
        : word.role === 'muted'
          ? 700
          : 800;

  // 3D kinetic swing + smart 4-frame directional entrance motion blur
  const slideY = interpolate(reveal, [0, 1], [44 * widthScale, 0]);
  const rotateX = interpolate(reveal, [0, 1], [-32, 0]);
  const translateZ = interpolate(reveal, [0, 1], [-70, 0]);
  const blurPx = interpolate(localFrame, [0, 4], [5.5, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  // Audio-reactive micro-punch on spoken hero word
  const audioPunch =
    isSpokenNow && word.role === 'hero' && !hasDarkInkBackground
      ? 1 + audioLevel * 0.045
      : 1;
  const activeLift = isSpokenNow && !hasDarkInkBackground ? -4 * widthScale : 0;

  // Chromatic RGB split flash for first 5 frames on climax hero impact
  const rgbSplit =
    isClimax && word.role === 'hero' && !hasDarkInkBackground && localFrame < 6
      ? interpolate(localFrame, [0, 5], [5 * widthScale, 0], {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
        })
      : 0;

  const textShadow = hasDarkInkBackground
    ? 'none'
    : rgbSplit > 0.3
      ? `${(-rgbSplit).toFixed(1)}px 0px rgba(34,211,238,0.85), ${rgbSplit.toFixed(1)}px 0px rgba(244,63,94,0.85), 0 10px 30px rgba(0,0,0,0.8)`
      : isClimax
        ? '0 12px 34px rgba(0, 0, 0, 0.78)'
        : '0 4px 18px rgba(0, 0, 0, 0.92), 0 1px 3px rgba(0, 0, 0, 0.96)';

  const tokenContent = (
    <span
      style={{
        display: 'inline-block',
        whiteSpace: 'nowrap',
        fontFamily,
        fontSize,
        fontWeight,
        fontStyle: word.role === 'serif_italic' ? 'italic' : 'normal',
        lineHeight: word.role === 'serif_italic' ? 0.98 : 1.04,
        letterSpacing:
          word.role === 'serif_italic'
            ? '-0.01em'
            : word.role === 'muted'
              ? '0.09em'
              : '-0.025em',
        textTransform: word.role === 'serif_italic' ? 'none' : 'uppercase',
        color: textColor,
        textShadow,
        WebkitTextStroke:
          hasDarkInkBackground || word.role === 'serif_italic' || word.role === 'muted'
            ? undefined
            : `${Math.max(1.5, Math.round(2.4 * widthScale))}px rgba(6, 6, 10, 0.85)`,
        paintOrder: 'stroke fill',
      }}
    >
      {word.text}
    </span>
  );

  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        opacity: Math.min(1, reveal * 1.25),
        transform: `translate3d(0px, ${(slideY + activeLift).toFixed(1)}px, ${translateZ.toFixed(1)}px) rotateX(${rotateX.toFixed(1)}deg) scale(${audioPunch.toFixed(4)})`,
        transformOrigin: '50% 80%',
        filter: blurPx > 0.15 ? `blur(${blurPx.toFixed(1)}px)` : undefined,
      }}
    >
      {word.fx && word.fx.type !== 'none' ? (
        <WordFxLayer
          fx={word.fx}
          wordStartFrame={startFrame}
          theme={theme}
          fontSize={fontSize}
        >
          {tokenContent}
        </WordFxLayer>
      ) : (
        tokenContent
      )}
    </span>
  );
};

export const KineticBeatStage: React.FC<{
  beats: KineticBeat[];
  theme: MotionThemePalette;
  audioLevel: number;
}> = ({ beats, theme, audioLevel }) => {
  const frame = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  const currentMs = (frame / fps) * 1000;
  const widthScale = width / 1080;

  const activeBeat = useMemo(
    () => beats.find((b) => currentMs >= b.startMs && currentMs <= b.endMs),
    [beats, currentMs]
  );

  if (!activeBeat) {
    return null;
  }

  const exitWindowMs = 220;
  const exitProgress = interpolate(
    currentMs,
    [Math.max(activeBeat.startMs, activeBeat.endMs - exitWindowMs), activeBeat.endMs],
    [0, 1],
    {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.bezier(0.4, 0, 1, 1),
    }
  );

  const beatOpacity = 1 - exitProgress;
  const beatExitY = -22 * widthScale * exitProgress;
  const beatExitRotX = 14 * exitProgress;
  const lines = groupWordsIntoLines(activeBeat.words);
  const isClimax = activeBeat.mode === 'climax';

  // Determine which line is currently active so older lines gently recede in 3D depth
  let latestActiveLineIdx = 0;
  lines.forEach((line, idx) => {
    const firstWord = line[0];
    if (firstWord && currentMs >= firstWord.startMs - 20) {
      latestActiveLineIdx = idx;
    }
  });

  return (
    <div
      style={{
        position: 'absolute',
        left: Math.round(58 * widthScale),
        right: Math.round(58 * widthScale),
        ...(isClimax
          ? {
              top: '28%',
              bottom: '20%',
              justifyContent: 'center',
            }
          : {
              bottom: '12%',
              justifyContent: 'flex-end',
            }),
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        pointerEvents: 'none',
        perspective: 1100,
        opacity: beatOpacity,
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: Math.round((isClimax ? 18 : 12) * widthScale),
          width: '100%',
          transformStyle: 'preserve-3d',
          transform: `translate3d(0px, ${beatExitY.toFixed(1)}px, 0px) rotateX(${beatExitRotX.toFixed(1)}deg) rotateY(${(activeBeat.cameraTiltDeg ?? 0).toFixed(1)}deg)`,
        }}
      >
        {lines.map((line, lineIdx) => {
          const isOlderLine = lineIdx < latestActiveLineIdx;
          const nextLineStart = lines[lineIdx + 1]?.[0]?.startMs ?? activeBeat.endMs;
          const recede = isOlderLine
            ? interpolate(currentMs, [nextLineStart, nextLineStart + 260], [0, 1], {
                extrapolateLeft: 'clamp',
                extrapolateRight: 'clamp',
                easing: Easing.bezier(0.22, 1, 0.36, 1),
              })
            : 0;
          const lineScale = 1 - recede * (isClimax ? 0.05 : 0.06);
          const lineOpacity = 1 - recede * (isClimax ? 0.16 : 0.24);

          return (
            <div
              key={`${activeBeat.id}-line-${lineIdx}`}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'center',
                alignItems: 'baseline',
                columnGap: Math.round((isClimax ? 26 : 22) * widthScale),
                rowGap: Math.round(12 * widthScale),
                textAlign: 'center',
                transformStyle: 'preserve-3d',
                scale: `${lineScale.toFixed(4)}`,
                opacity: lineOpacity,
              }}
            >
              {line.map((word, wordIdx) => (
                <KineticWordToken
                  key={`${activeBeat.id}-${lineIdx}-${wordIdx}-${word.startMs}`}
                  word={word}
                  beatMode={activeBeat.mode}
                  theme={theme}
                  widthScale={widthScale}
                  audioLevel={audioLevel}
                />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
};
