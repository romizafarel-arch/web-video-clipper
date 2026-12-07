import React from 'react';
import { Audio, Video } from '@remotion/media';
import {
  AbsoluteFill,
  Easing,
  interpolate,
  OffthreadVideo,
  Sequence,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import {
  ExplainerSceneRenderer,
  StatusPillBadge,
  ThemedBackdrop,
} from './components/HybridExplainerScenes';
import {
  BOUNCE_SPRING,
  getHybridTheme,
  resolveToneColor,
  type HybridThemePalette,
} from './themes';
import type {
  BehindHeadTitleCue,
  HybridMotionSpec,
  HybridScene,
  TalkingCaptionCue,
  TalkingHeadScene,
} from './types';

function msToFrame(ms: number, fps: number): number {
  return Math.max(0, Math.round((ms / 1000) * fps));
}

function mergeExplainerBackdropSpans(
  scenes: HybridScene[],
  fps: number
): { from: number; durationInFrames: number }[] {
  const spans: { from: number; end: number }[] = [];
  for (const scene of scenes) {
    if (scene.kind !== 'explainer') continue;
    const from = msToFrame(scene.startMs, fps);
    const end = Math.max(from + 1, msToFrame(scene.endMs, fps));
    const prev = spans[spans.length - 1];
    if (prev && from - prev.end <= 5) {
      prev.end = Math.max(prev.end, end);
    } else {
      spans.push({ from, end });
    }
  }
  return spans.map((s) => ({ from: s.from, durationInFrames: s.end - s.from }));
}

function mergeTalkingHeadSpans(
  scenes: HybridScene[],
  fps: number,
  totalFrames: number
): { from: number; durationInFrames: number }[] {
  const spans: { from: number; end: number }[] = [];
  for (const scene of scenes) {
    if (scene.kind !== 'talking_head') continue;
    const from = msToFrame(scene.startMs, fps);
    const end = Math.min(totalFrames, Math.max(from + 1, msToFrame(scene.endMs, fps)));
    const prev = spans[spans.length - 1];
    if (prev && from - prev.end <= 2) {
      prev.end = Math.max(prev.end, end);
    } else {
      spans.push({ from, end });
    }
  }
  if (spans.length === 0 && totalFrames > 0) {
    return [{ from: 0, durationInFrames: totalFrames }];
  }
  return spans.map((s) => ({ from: s.from, durationInFrames: Math.max(1, s.end - s.from) }));
}

const BehindHeadTitle: React.FC<{
  cue: BehindHeadTitleCue;
  sceneStartMs: number;
  sceneDurationFrames: number;
  theme: HybridThemePalette;
}> = ({ cue, sceneStartMs, sceneDurationFrames, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const startLocal =
    cue.startMs !== undefined
      ? Math.max(0, msToFrame(cue.startMs - sceneStartMs, fps))
      : 6;
  const endLocal =
    cue.endMs !== undefined
      ? Math.min(sceneDurationFrames, msToFrame(cue.endMs - sceneStartMs, fps))
      : Math.max(startLocal + 15, sceneDurationFrames - 6);

  const eyebrowIn = spring({
    fps,
    frame: Math.max(0, frame - startLocal),
    config: BOUNCE_SPRING,
  });
  const titleIn = spring({
    fps,
    frame: Math.max(0, frame - (startLocal + 4)),
    config: { damping: 13, stiffness: 155, mass: 0.85 },
  });
  const fadeOut = interpolate(
    frame,
    [Math.max(startLocal, endLocal - 12), endLocal],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }
  );

  if (frame < startLocal || frame > endLocal) return null;

  const topColor = cue.accentColor ?? theme.accentBright;
  const midColor = cue.accentColor ?? theme.accent;
  const bottomColor = theme.accentDeep;

  return (
    <AbsoluteFill
      style={{
        alignItems: 'center',
        paddingTop: cue.topPx ?? 82,
        opacity: fadeOut,
        pointerEvents: 'none',
      }}
    >
      {cue.eyebrow && (
        <div
          style={{
            fontFamily: theme.bodyFont,
            fontWeight: 800,
            fontSize: 42,
            letterSpacing: '0.22em',
            color: theme.inkPrimary,
            textShadow: '0 6px 24px rgba(0,0,0,0.48)',
            textTransform: 'uppercase',
            opacity: interpolate(eyebrowIn, [0, 0.4], [0, 1], {
              extrapolateRight: 'clamp',
            }),
            translate: `0px ${interpolate(eyebrowIn, [0, 1], [26, 0])}px`,
          }}
        >
          {cue.eyebrow}
        </div>
      )}
      <div
        style={{
          marginTop: -4,
          fontFamily: theme.displayFont,
          fontWeight: 900,
          fontSize: cue.fontSize ?? 286,
          lineHeight: 0.88,
          letterSpacing: '-0.02em',
          background: `linear-gradient(180deg, ${topColor} 0%, ${midColor} 58%, ${bottomColor} 100%)`,
          WebkitBackgroundClip: 'text',
          WebkitTextFillColor: 'transparent',
          filter: 'drop-shadow(0 18px 34px rgba(5, 8, 16, 0.54))',
          textTransform: 'uppercase',
          scale: `${interpolate(titleIn, [0, 1], [0.76, 1])}`,
          translate: `0px ${interpolate(titleIn, [0, 1], [42, 0])}px`,
          opacity: interpolate(titleIn, [0, 0.3], [0, 1], {
            extrapolateRight: 'clamp',
          }),
        }}
      >
        {cue.title}
      </div>
    </AbsoluteFill>
  );
};

const TalkingCaptionOverlay: React.FC<{
  captions: TalkingCaptionCue[];
  sceneStartMs: number;
  theme: HybridThemePalette;
}> = ({ captions, sceneStartMs, theme }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const absMs = sceneStartMs + (frame / fps) * 1000;

  const active = captions.find((c) => absMs >= c.startMs && absMs < c.endMs);
  if (!active) return null;

  const localCueFrame = Math.max(0, msToFrame(absMs - active.startMs, fps));
  const pop = spring({ fps, frame: localCueFrame, config: BOUNCE_SPRING });
  const highlightDelay =
    active.highlightAtMs !== undefined
      ? Math.max(0, msToFrame(active.highlightAtMs - active.startMs, fps))
      : 0;
  const highlightActive = localCueFrame >= highlightDelay;
  const highlightColor = resolveToneColor(active.pillTone ?? 'accent', theme);

  const isPill =
    active.highlightStyle === 'pill' || active.highlightStyle === 'solid_pill';

  return (
    <AbsoluteFill
      style={{
        justifyContent: 'flex-end',
        alignItems: 'center',
        paddingBottom: 305,
        paddingLeft: 56,
        paddingRight: 56,
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 16,
          textAlign: 'center',
          scale: `${interpolate(pop, [0, 1], [0.88, 1])}`,
          translate: `0px ${interpolate(pop, [0, 1], [18, 0])}px`,
          opacity: interpolate(pop, [0, 0.3], [0, 1], {
            extrapolateRight: 'clamp',
          }),
        }}
      >
        {isPill ? (
          <>
            {active.leadText && (
              <div
                style={{
                  fontFamily: theme.displayFont,
                  fontWeight: 900,
                  fontSize: 52,
                  color: theme.inkPrimary,
                  textTransform: 'uppercase',
                  textShadow: '0 8px 26px rgba(0,0,0,0.82)',
                }}
              >
                {active.leadText}
              </div>
            )}
            {active.highlightText && (
              <StatusPillBadge
                text={active.highlightText}
                delayFrames={highlightDelay}
                dotColor={highlightColor}
                solid={active.highlightStyle === 'solid_pill'}
                theme={theme}
              />
            )}
          </>
        ) : (
          <div
            style={{
              fontFamily: theme.displayFont,
              fontWeight: 900,
              fontSize: active.leadText ? 56 : 78,
              lineHeight: 1.1,
              color: theme.inkPrimary,
              textTransform: 'uppercase',
              textShadow: '0 8px 28px rgba(0,0,0,0.8)',
            }}
          >
            {active.leadText ? `${active.leadText} ` : ''}
            {active.highlightText && (
              <span
                style={{
                  color: highlightActive ? highlightColor : theme.inkPrimary,
                }}
              >
                {active.highlightText}
              </span>
            )}
          </div>
        )}
      </div>
    </AbsoluteFill>
  );
};

function computeCameraTransform(
  scenes: HybridScene[],
  frame: number,
  fps: number
): { scale: number; origin: string } {
  const absMs = (frame / fps) * 1000;
  for (const scene of scenes) {
    if (
      scene.kind === 'talking_head' &&
      scene.cameraZoom &&
      absMs >= scene.startMs &&
      absMs <= scene.endMs
    ) {
      const s = interpolate(
        absMs,
        [scene.startMs, scene.endMs],
        [scene.cameraZoom.from, scene.cameraZoom.to],
        {
          extrapolateLeft: 'clamp',
          extrapolateRight: 'clamp',
          easing: Easing.bezier(0.22, 1, 0.36, 1),
        }
      );
      const ox = scene.cameraZoom.originX ?? 54;
      const oy = scene.cameraZoom.originY ?? 34;
      return { scale: s, origin: `${ox}% ${oy}%` };
    }
  }
  return { scale: 1, origin: '54% 34%' };
}

const BaseTalkingHeadLayer: React.FC<{
  videoSrc: string;
  scenes: HybridScene[];
  spanFrom: number;
}> = ({ videoSrc, scenes, spanFrom }) => {
  const localFrame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const globalFrame = spanFrom + localFrame;
  const { scale, origin } = computeCameraTransform(scenes, globalFrame, fps);

  return (
    <AbsoluteFill style={{ scale: `${scale}`, transformOrigin: origin }}>
      <Video
        src={videoSrc}
        muted
        trimBefore={spanFrom}
        objectFit="cover"
        style={{ width: '100%', height: '100%' }}
      />
    </AbsoluteFill>
  );
};

const TalkingHeadSceneOverlay: React.FC<{
  scene: TalkingHeadScene;
  allScenes: HybridScene[];
  foregroundMaskVideoSrc?: string;
  foregroundMaskStartSec?: number;
  hideCaptions?: boolean;
  durationInFrames: number;
  theme: HybridThemePalette;
}> = ({
  scene,
  allScenes,
  foregroundMaskVideoSrc,
  foregroundMaskStartSec = 0,
  hideCaptions = false,
  durationInFrames,
  theme,
}) => {
  const localFrame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const globalFrame = msToFrame(scene.startMs, fps) + localFrame;
  const { scale, origin } = computeCameraTransform(allScenes, globalFrame, fps);

  const maskStartFrom = Math.max(
    0,
    Math.round((scene.startMs / 1000 - foregroundMaskStartSec) * fps)
  );

  return (
    <>
      {scene.behindHeadTitle && (
        <BehindHeadTitle
          cue={scene.behindHeadTitle}
          sceneStartMs={scene.startMs}
          sceneDurationFrames={durationInFrames}
          theme={theme}
        />
      )}

      {scene.behindHeadTitle && foregroundMaskVideoSrc && (
        <AbsoluteFill
          style={{
            scale: `${scale}`,
            transformOrigin: origin,
            pointerEvents: 'none',
          }}
        >
          <OffthreadVideo
            src={foregroundMaskVideoSrc}
            startFrom={maskStartFrom}
            transparent
            muted
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        </AbsoluteFill>
      )}

      <AbsoluteFill
        style={{
          background:
            'linear-gradient(180deg, rgba(6,10,18,0.16) 0%, rgba(6,10,18,0) 28%, rgba(6,10,18,0) 56%, rgba(6,10,18,0.82) 100%)',
          pointerEvents: 'none',
        }}
      />

      {!hideCaptions && (
        <TalkingCaptionOverlay
          captions={scene.captions}
          sceneStartMs={scene.startMs}
          theme={theme}
        />
      )}
    </>
  );
};

export const HybridMotionComposition: React.FC<HybridMotionSpec> = (props) => {
  const { fps, durationInFrames: totalFrames } = useVideoConfig();
  const theme = getHybridTheme(props.theme, props.accentOverride);
  const backdropSpans = mergeExplainerBackdropSpans(props.scenes, fps);
  const talkingSpans = mergeTalkingHeadSpans(props.scenes, fps, totalFrames);

  // Collect SFX trigger frames automatically from scene transitions + key beats
  const whooshFrames: number[] = [];
  const popFrames: number[] = [];

  for (const scene of props.scenes) {
    const startF = msToFrame(scene.startMs, fps);
    if (scene.kind === 'talking_head') {
      if (scene.behindHeadTitle) {
        whooshFrames.push(
          scene.behindHeadTitle.startMs !== undefined
            ? msToFrame(scene.behindHeadTitle.startMs, fps)
            : startF + 8
        );
      } else if (startF > 0) {
        whooshFrames.push(startF);
      }
      if (!props.hideTalkingCaptions) {
        for (const cap of scene.captions) {
          if (cap.popSfx) {
            popFrames.push(msToFrame(cap.highlightAtMs ?? cap.startMs, fps));
          }
        }
      }
    } else {
      whooshFrames.push(startF);
      if (scene.payload.archetype === 'metaphor_stage') {
        popFrames.push(msToFrame(scene.payload.actionAtMs, fps));
      } else if (scene.payload.archetype === 'surface_vs_depth') {
        for (const t of scene.payload.tags) {
          popFrames.push(msToFrame(t.appearMs, fps));
        }
      } else if (scene.payload.archetype === 'process_cycle') {
        for (const t of scene.payload.tags) {
          popFrames.push(msToFrame(t.appearMs, fps));
        }
      }
    }
  }

  return (
    <AbsoluteFill style={{ backgroundColor: theme.bgEdge, overflow: 'hidden' }}>
      {/* Continuous Clean Audio + Talking-Head Video Only When Visible */}
      {props.videoSrc && <Audio src={props.videoSrc} />}
      {props.videoSrc &&
        talkingSpans.map((span, idx) => (
          <Sequence
            key={`base-video-${idx}`}
            from={span.from}
            durationInFrames={span.durationInFrames}
          >
            <BaseTalkingHeadLayer
              videoSrc={props.videoSrc}
              scenes={props.scenes}
              spanFrom={span.from}
            />
          </Sequence>
        ))}

      {/* Continuous Themed Backdrop for consecutive Explainer scenes (zero bleed) */}
      {backdropSpans.map((span, idx) => (
        <Sequence
          key={`backdrop-${idx}`}
          from={span.from}
          durationInFrames={span.durationInFrames}
        >
          <ThemedBackdrop theme={theme} />
        </Sequence>
      ))}

      {/* Scene Stack */}
      {props.scenes.map((scene) => {
        const from = msToFrame(scene.startMs, fps);
        const durationInFrames = Math.max(
          1,
          msToFrame(scene.endMs, fps) - from
        );

        return (
          <Sequence
            key={scene.id}
            from={from}
            durationInFrames={durationInFrames}
          >
            {scene.kind === 'talking_head' ? (
              <TalkingHeadSceneOverlay
                scene={scene}
                allScenes={props.scenes}
                foregroundMaskVideoSrc={props.foregroundMaskVideoSrc}
                foregroundMaskStartSec={props.foregroundMaskStartSec}
                hideCaptions={props.hideTalkingCaptions}
                durationInFrames={durationInFrames}
                theme={theme}
              />
            ) : (
              <ExplainerSceneRenderer
                payload={scene.payload}
                sceneStartMs={scene.startMs}
                durationInFrames={durationInFrames}
                theme={theme}
              />
            )}
          </Sequence>
        );
      })}

      {/* Subtle Micro-SFX Track */}
      {(() => {
        const whooshUrl = props.sfxWhooshSrc;
        if (!whooshUrl) return null;
        return whooshFrames.map((f, idx) => (
          <Sequence
            key={`whoosh-${idx}-${f}`}
            from={f}
            durationInFrames={Math.round(0.6 * fps)}
          >
            <Audio src={whooshUrl} volume={0.13} />
          </Sequence>
        ));
      })()}

      {(() => {
        const popUrl = props.sfxPopSrc;
        if (!popUrl) return null;
        return popFrames.map((f, idx) => (
          <Sequence
            key={`pop-${idx}-${f}`}
            from={f}
            durationInFrames={Math.round(0.35 * fps)}
          >
            <Audio src={popUrl} volume={0.18} />
          </Sequence>
        ));
      })()}
    </AbsoluteFill>
  );
};
