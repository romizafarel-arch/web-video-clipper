import React, { useMemo } from 'react';
import { Video } from '@remotion/media';
import {
  AbsoluteFill,
  Easing,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { CinemaFinishingLayer, ClimaxVectorAccent } from './components/CinemaFinishingLayer';
import { DepthBackdropLayer } from './components/DepthBackdropLayer';
import { KineticBeatStage } from './components/KineticBeatStage';
import { getMotionTheme } from './themes';
import type { KineticBeat, MotionTimelineSpec } from './types';

function resolveVideoSrc(src: string): string {
  if (/^https?:\/\//i.test(src) || src.startsWith('/')) {
    return src;
  }
  return staticFile(src);
}

const HairlineProgressBar: React.FC<{ accentColor: string }> = ({ accentColor }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const pct = Math.min(100, Math.max(0, (frame / Math.max(1, durationInFrames - 1)) * 100));

  return (
    <div
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: 6,
        backgroundColor: 'rgba(255, 255, 255, 0.16)',
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          width: `${pct}%`,
          height: '100%',
          backgroundColor: accentColor,
        }}
      />
    </div>
  );
};

interface CameraState {
  scale: number;
  tx: number;
  ty: number;
  rotDeg: number;
  climaxStrength: number;
  lightLeakStrength: number;
  lightLeakColor: string;
}

function computeCameraState(
  beats: KineticBeat[],
  frame: number,
  fps: number,
  audioLevel: number,
  defaultAccent: string
): CameraState {
  const nowMs = (frame / fps) * 1000;
  const tSec = frame / fps;

  // Subtle organic handheld breathing (never dead tripod)
  let tx = Math.sin(tSec * 1.15) * 4.5 + Math.cos(tSec * 0.62) * 2.5;
  let ty = Math.cos(tSec * 0.95) * 3.5;
  let rotDeg = Math.sin(tSec * 0.72) * 0.28;
  let scale = 1.02 + audioLevel * 0.008;
  let climaxStrength = 0;
  let lightLeakStrength = 0;
  let lightLeakColor = defaultAccent;

  for (const beat of beats) {
    const padMs = 260;
    if (nowMs >= beat.startMs - padMs && nowMs <= beat.endMs + padMs) {
      const targetScale = beat.zoomScale ?? (beat.mode === 'climax' ? 1.12 : 1.04);
      const rampMs = Math.min(340, (beat.endMs - beat.startMs) / 2.5);
      const localScale = interpolate(
        nowMs,
        [beat.startMs, beat.startMs + rampMs, beat.endMs - rampMs, beat.endMs],
        [1.02, targetScale, targetScale, 1.02],
        {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: Easing.bezier(0.22, 1, 0.36, 1),
        }
      );
      scale = Math.max(scale, localScale + audioLevel * 0.01);

      if (beat.mode === 'climax') {
        const localClimax = interpolate(
          nowMs,
          [beat.startMs - 140, beat.startMs + 180, beat.endMs - 220, beat.endMs + 160],
          [0, 1, 1, 0],
          {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: Easing.bezier(0.22, 1, 0.36, 1),
          }
        );
        climaxStrength = Math.max(climaxStrength, localClimax);

        // Anamorphic light leak flash right on climax entry
        if (nowMs >= beat.startMs - 120 && nowMs <= beat.startMs + 520) {
          const leak = interpolate(
            nowMs,
            [beat.startMs - 120, beat.startMs + 90, beat.startMs + 520],
            [0, 1, 0],
            { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
          );
          if (leak > lightLeakStrength) {
            lightLeakStrength = leak;
            lightLeakColor = beat.lightLeakColor || defaultAccent;
          }
        }
      }

      if (beat.shake && beat.shake > 0 && nowMs >= beat.startMs && nowMs <= beat.startMs + 420) {
        const decay = 1 - (nowMs - beat.startMs) / 420;
        tx += Math.sin(frame * 2.4) * beat.shake * decay;
        ty += Math.cos(frame * 3.1) * beat.shake * 0.65 * decay;
        rotDeg += Math.sin(frame * 2.1) * (beat.shake * 0.14) * decay;
      }
    }
  }

  return { scale, tx, ty, rotDeg, climaxStrength, lightLeakStrength, lightLeakColor };
}

export const KineticMotionComposition: React.FC<MotionTimelineSpec> = (props) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const theme = getMotionTheme(props.theme, props.accentColor);
  const nowMs = (frame / fps) * 1000;

  const audioLevel =
    props.audioEnergy && props.audioEnergy.length > 0
      ? props.audioEnergy[Math.max(0, Math.min(props.audioEnergy.length - 1, frame))]
      : 0.25;

  const cam = computeCameraState(props.beats, frame, fps, audioLevel, theme.accent);
  const activeBeat = useMemo(
    () => props.beats.find((b) => nowMs >= b.startMs && nowMs <= b.endMs),
    [props.beats, nowMs]
  );

  // Parallax transform for behind-head depth layer (0.65x camera motion -> genuine 3D separation!)
  const bgVideoTransform = `translate3d(${cam.tx.toFixed(2)}px, ${cam.ty.toFixed(2)}px, 0) scale(${cam.scale.toFixed(4)}) rotate(${cam.rotDeg.toFixed(2)}deg)`;
  const depthParallaxTransform = `translate3d(${(cam.tx * 0.55).toFixed(2)}px, ${(cam.ty * 0.55).toFixed(2)}px, 0) scale(${(1 + (cam.scale - 1) * 0.65).toFixed(4)})`;

  const brightness = 1 - 0.56 * cam.climaxStrength;
  const saturate = 1 - 0.28 * cam.climaxStrength;
  const climaxBgFilter =
    cam.climaxStrength > 0.01
      ? `brightness(${brightness.toFixed(3)}) contrast(${(1 + 0.12 * cam.climaxStrength).toFixed(2)}) saturate(${saturate.toFixed(2)})`
      : undefined;

  return (
    <AbsoluteFill style={{ backgroundColor: '#06060A', overflow: 'hidden' }}>
      {/* LAYER 1: Original Clean Background Video inside Cinematic Camera Rig */}
      <AbsoluteFill
        style={{
          transform: bgVideoTransform,
          transformOrigin: '54% 36%',
          filter: climaxBgFilter,
        }}
      >
        <Video
          src={resolveVideoSrc(props.videoSrc)}
          objectFit="cover"
          style={{ width: '100%', height: '100%' }}
        />
      </AbsoluteFill>

      {/* LAYER 2A: TRUE BEHIND-SUBJECT DEPTH GRAPHICS (Occluded by Foreground Alpha Person!) */}
      {activeBeat?.depthBackdrop ? (
        <AbsoluteFill
          style={{
            transform: depthParallaxTransform,
            transformOrigin: '50% 35%',
          }}
        >
          <DepthBackdropLayer
            cue={activeBeat.depthBackdrop}
            beatStartMs={activeBeat.startMs}
            beatEndMs={activeBeat.endMs}
            theme={theme}
            audioLevel={audioLevel}
          />
        </AbsoluteFill>
      ) : null}

      {/* LAYER 2B: Procedural Climax Vector Accents BEHIND Speaker (ECG Spike / Collage Stripes) */}
      {activeBeat?.climaxGraphic && activeBeat.climaxGraphic !== 'none' ? (
        <AbsoluteFill
          style={{
            transform: depthParallaxTransform,
            transformOrigin: '50% 45%',
          }}
        >
          <ClimaxVectorAccent
            kind={activeBeat.climaxGraphic}
            beatStartMs={activeBeat.startMs}
            beatEndMs={activeBeat.endMs}
            accentColor={theme.accent}
            dangerColor={theme.danger}
            audioLevel={audioLevel}
          />
        </AbsoluteFill>
      ) : null}

      {/* LAYER 3: FOREGROUND ALPHA PERSON CUTOUT (VP9 yuva420p — sits ON TOP of Layer 2!) */}
      {props.foregroundMaskVideoSrc ? (
        <AbsoluteFill
          style={{
            transform: bgVideoTransform,
            transformOrigin: '54% 36%',
            filter: climaxBgFilter,
            pointerEvents: 'none',
          }}
        >
          <Video
            src={resolveVideoSrc(props.foregroundMaskVideoSrc)}
            muted
            objectFit="cover"
            style={{ width: '100%', height: '100%' }}
          />
        </AbsoluteFill>
      ) : null}

      {/* Smooth Cinema Scrim (Bottom Readability in Flow, Deep Radial Focus in Climax) */}
      <AbsoluteFill
        style={{
          background:
            cam.climaxStrength > 0.02
              ? `radial-gradient(ellipse at 50% 48%, rgba(6,6,10,${(0.16 * cam.climaxStrength).toFixed(2)}) 0%, rgba(6,6,10,${(0.74 * cam.climaxStrength).toFixed(2)}) 100%)`
              : 'linear-gradient(180deg, rgba(6,6,10,0.14) 0%, rgba(6,6,10,0) 22%, rgba(6,6,10,0) 58%, rgba(6,6,10,0.78) 100%)',
          pointerEvents: 'none',
        }}
      />

      {/* LAYER 4: Foreground 3D Kinetic Typography Stage */}
      <KineticBeatStage beats={props.beats} theme={theme} audioLevel={audioLevel} />

      {/* LAYER 5: Audio-Reactive Voice Wave + Anamorphic Light Leak + Film Grain */}
      <CinemaFinishingLayer
        audioEnergy={props.audioEnergy}
        showAudioWave={props.showAudioWave}
        filmGrain={props.filmGrain}
        lightLeakStrength={cam.lightLeakStrength}
        lightLeakColor={cam.lightLeakColor}
        theme={theme}
      />

      {props.showProgressBar ? <HairlineProgressBar accentColor={theme.accent} /> : null}
    </AbsoluteFill>
  );
};
