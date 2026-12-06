import React from 'react';
import { Easing, interpolate, useCurrentFrame, useVideoConfig } from 'remotion';
import type { MotionThemePalette } from '../themes';

/**
 * Animated cinema finishing layer:
 * 1. Deterministic 15fps celluloid grain overlay (fuses vector graphics + video footage)
 * 2. Anamorphic light-leak sweep on climax beat entry
 * 3. Real-time audio-reactive symmetric waveform driven by FFmpeg+NumPy RMS energy
 */
export const CinemaFinishingLayer: React.FC<{
  audioEnergy?: number[];
  showAudioWave?: boolean;
  filmGrain?: boolean;
  lightLeakStrength: number;
  lightLeakColor: string;
  theme: MotionThemePalette;
}> = ({
  audioEnergy,
  showAudioWave = true,
  filmGrain = true,
  lightLeakStrength,
  lightLeakColor,
  theme,
}) => {
  const frame = useCurrentFrame();
  const { width } = useVideoConfig();
  const widthScale = width / 1080;

  // Shift grain every 2 frames (~15fps film cadence)
  const grainSeed = Math.floor(frame / 2) % 30;
  const grainShiftX = ((grainSeed * 37) % 120) - 60;
  const grainShiftY = ((grainSeed * 71) % 120) - 60;

  // 18-bar symmetric audio spectrum sampled around current frame
  const barCount = 18;
  const bars = React.useMemo(() => {
    const out: number[] = [];
    for (let i = 0; i < barCount; i++) {
      const distFromCenter = Math.abs(i - (barCount - 1) / 2) / ((barCount - 1) / 2);
      const offset = Math.round((i - barCount / 2) * 1.2);
      const idx = Math.max(0, Math.min((audioEnergy?.length ?? 1) - 1, frame + offset));
      const raw = audioEnergy && audioEnergy.length > 0 ? audioEnergy[idx] : 0.2;
      const shapeWeight = 1 - distFromCenter * 0.55;
      const harmonic = 0.78 + 0.22 * Math.sin(frame * 0.45 + i * 1.15);
      out.push(Math.min(1, Math.max(0.08, raw * shapeWeight * harmonic)));
    }
    return out;
  }, [audioEnergy, frame]);

  return (
    <>
      {/* Anamorphic light-leak sweep on beat transition */}
      {lightLeakStrength > 0.01 ? (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            pointerEvents: 'none',
            mixBlendMode: 'screen',
            opacity: lightLeakStrength * 0.52,
            background: `radial-gradient(ellipse 90% 45% at ${Math.round(
              20 + lightLeakStrength * 60
            )}% 18%, ${lightLeakColor} 0%, rgba(0,0,0,0) 70%)`,
          }}
        />
      ) : null}

      {/* Climax graphic overlays are handled separately; here is subtle audio-reactive spectrum */}
      {showAudioWave && audioEnergy && audioEnergy.length > 0 ? (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            bottom: Math.round(54 * widthScale),
            translate: '-50% 0',
            display: 'flex',
            alignItems: 'center',
            gap: Math.round(7 * widthScale),
            height: Math.round(44 * widthScale),
            pointerEvents: 'none',
            opacity: 0.72,
          }}
        >
          {bars.map((v, idx) => (
            <div
              key={idx}
              style={{
                width: Math.max(3, Math.round(5 * widthScale)),
                height: Math.max(
                  Math.round(5 * widthScale),
                  Math.round(v * 42 * widthScale)
                ),
                borderRadius: 999,
                backgroundColor: idx % 3 === 0 ? theme.accent : 'rgba(255,255,255,0.78)',
              }}
            />
          ))}
        </div>
      ) : null}

      {/* Subtle procedural film grain */}
      {filmGrain ? (
        <svg
          style={{
            position: 'absolute',
            inset: '-10%',
            width: '120%',
            height: '120%',
            pointerEvents: 'none',
            opacity: 0.055,
            mixBlendMode: 'overlay',
            translate: `${grainShiftX}px ${grainShiftY}px`,
          }}
        >
          <filter id={`film-grain-${grainSeed}`}>
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.82"
              numOctaves="2"
              seed={grainSeed + 1}
              stitchTiles="stitch"
            />
          </filter>
          <rect width="100%" height="100%" filter={`url(#film-grain-${grainSeed})`} />
        </svg>
      ) : null}
    </>
  );
};

/**
 * Full-width procedural vector graphic behind climax kinetic typography
 * (e.g., animated escalating ECG/infection spike line during peak beat).
 */
export const ClimaxVectorAccent: React.FC<{
  kind: 'bandage_collage' | 'heartbeat_spike';
  beatStartMs: number;
  beatEndMs: number;
  accentColor: string;
  dangerColor: string;
  audioLevel: number;
}> = ({ kind, beatStartMs, beatEndMs, accentColor, dangerColor, audioLevel }) => {
  const frame = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  const widthScale = width / 1080;
  const nowMs = (frame / fps) * 1000;
  const drawProg = interpolate(nowMs, [beatStartMs, beatStartMs + 1400], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.16, 1, 0.3, 1),
  });
  const fadeOut = interpolate(nowMs, [beatEndMs - 240, beatEndMs], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  if (kind === 'heartbeat_spike') {
    return (
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: '39%',
          height: Math.round(240 * widthScale),
          pointerEvents: 'none',
          opacity: 0.72 * fadeOut,
        }}
      >
        <svg viewBox="0 0 1080 240" width="100%" height="100%" preserveAspectRatio="none">
          <path
            d="M 0 185 L 180 185 L 240 160 L 290 205 L 350 95 L 415 215 L 490 70 L 560 190 L 640 42 L 710 175 L 795 22 L 875 160 L 960 14 L 1080 14"
            fill="none"
            stroke={dangerColor}
            strokeWidth={6 + audioLevel * 5}
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={1000}
            strokeDasharray="1000"
            strokeDashoffset={1000 * (1 - drawProg)}
          />
          <path
            d="M 0 185 L 180 185 L 240 160 L 290 205 L 350 95 L 415 215 L 490 70 L 560 190 L 640 42 L 710 175 L 795 22 L 875 160 L 960 14 L 1080 14"
            fill="none"
            stroke={accentColor}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.7"
            pathLength={1000}
            strokeDasharray="1000"
            strokeDashoffset={1000 * (1 - drawProg)}
          />
        </svg>
      </div>
    );
  }

  // bandage_collage: diagonal adhesive X-cross accents framing the climax stage
  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        opacity: 0.24 * fadeOut,
      }}
    >
      <div
        style={{
          position: 'absolute',
          top: '34%',
          left: '-15%',
          width: '130%',
          height: Math.round(90 * widthScale),
          rotate: '-11deg',
          background: `repeating-linear-gradient(90deg, ${accentColor} 0px, ${accentColor} 28px, transparent 28px, transparent 42px)`,
          clipPath: `inset(0 ${Math.round((1 - drawProg) * 100)}% 0 0)`,
        }}
      />
    </div>
  );
};
