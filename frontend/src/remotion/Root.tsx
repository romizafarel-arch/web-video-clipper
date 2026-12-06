import React from 'react';
import { Composition } from 'remotion';
import { HybridMotionComposition } from './HybridMotionComposition';
import { KineticMotionComposition } from './KineticMotionComposition';
import {
  resolveCanvasSize,
  type HybridMotionSpec,
  type MotionTimelineSpec,
} from './types';

const DEFAULT_SPEC: MotionTimelineSpec = {
  version: 1,
  videoSrc: '',
  aspectRatio: '9:16',
  fps: 30,
  durationInFrames: 150,
  theme: 'editorial_vox',
  accentColor: '#FACC15',
  showProgressBar: true,
  beats: [],
};

const DEFAULT_HYBRID_SPEC: HybridMotionSpec = {
  version: 2,
  videoSrc: '',
  aspectRatio: '9:16',
  fps: 30,
  durationInFrames: 150,
  theme: 'slate_crimson',
  scenes: [],
};

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="HybridMotionClip"
        component={HybridMotionComposition}
        durationInFrames={DEFAULT_HYBRID_SPEC.durationInFrames}
        fps={DEFAULT_HYBRID_SPEC.fps}
        width={1080}
        height={1920}
        defaultProps={DEFAULT_HYBRID_SPEC}
        calculateMetadata={({ props }) => {
          const { width, height } = resolveCanvasSize(props.aspectRatio || '9:16', 1);
          return {
            width,
            height,
            fps: props.fps || 30,
            durationInFrames: Math.max(1, props.durationInFrames || 150),
          };
        }}
      />
      <Composition
        id="KineticMotionClip"
        component={KineticMotionComposition}
        durationInFrames={DEFAULT_SPEC.durationInFrames}
        fps={DEFAULT_SPEC.fps}
        width={1080}
        height={1920}
        defaultProps={DEFAULT_SPEC}
        calculateMetadata={({ props }) => {
          const { width, height } = resolveCanvasSize(props.aspectRatio || '9:16', 1);
          return {
            width,
            height,
            fps: props.fps || 30,
            durationInFrames: Math.max(1, props.durationInFrames || 150),
          };
        }}
      />
    </>
  );
};
