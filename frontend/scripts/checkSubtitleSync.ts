import assert from 'node:assert/strict';
import {
  getIllustrationTranscript,
  isKnownIllustrationTranscriptText,
  resolveSyncedIllustrationCues,
  getActiveWordFromCues,
} from '../src/lib/illustrationTranscript.ts';
import {
  getAspectHeightOverWidth,
  buildHeightScaledFontSize,
  getMotionPresetFontSize,
  getSubtitleVerticalLayout,
} from '../src/lib/subtitleLayout.ts';

const combos = [
  ['16:9', 'podcast'],
  ['1:1', 'podcast'],
  ['9:16', 'podcast'],
  ['9:16', 'dual'],
  ['9:16', 'gaming'],
  ['9:16', 'single'],
  ['9:16', 'center'],
] as const;

for (const [ratio, framing] of combos) {
  const entry = getIllustrationTranscript(ratio, framing);
  assert.ok(entry.text.length > 0, `empty text for ${ratio} ${framing}`);
  assert.ok(entry.cues.length > 0, `empty cues for ${ratio} ${framing}`);
  assert.equal(isKnownIllustrationTranscriptText(entry.text), true);

  const resolved = resolveSyncedIllustrationCues(entry.text, ratio, framing);
  assert.ok(resolved && resolved.length === entry.cues.length);

  for (const cue of entry.cues) {
    assert.ok(cue.start <= cue.end, `invalid cue range in ${entry.key}`);
    let prevStart = -1;
    for (const w of cue.words) {
      assert.ok(w.start >= prevStart && w.end >= w.start && w.end <= 6.05, `bad word timing in ${entry.key}: ${w.word}`);
      prevStart = w.start;
    }
  }

  const active = getActiveWordFromCues(entry.cues, 1.5);
  assert.ok(active.activeWord.length > 0, `no active word at 1.5s for ${entry.key}`);
}

assert.equal(isKnownIllustrationTranscriptText('TEKS CUSTOM USER'), false);
assert.equal(resolveSyncedIllustrationCues('TEKS CUSTOM USER', '9:16', 'podcast'), null);

// Mirror backend clipper.py margin_v and motion_subtitles.py allow_center
assert.deepEqual(
  getSubtitleVerticalLayout({ aspectRatio: '9:16', framingMode: 'gaming', gamingLayout: 'cam_bottom', presetId: 'hormozi' }),
  { mode: 'bottom', bottomPercent: 27 }
);
assert.deepEqual(
  getSubtitleVerticalLayout({ aspectRatio: '9:16', framingMode: 'gaming', gamingLayout: 'cam_top', presetId: 'hormozi' }),
  { mode: 'bottom', bottomPercent: 16 }
);
assert.deepEqual(
  getSubtitleVerticalLayout({ aspectRatio: '9:16', framingMode: 'dual', presetId: 'hormozi' }),
  { mode: 'bottom', bottomPercent: 12 }
);
assert.deepEqual(
  getSubtitleVerticalLayout({ aspectRatio: '9:16', framingMode: 'podcast', presetId: 'hormozi' }),
  { mode: 'bottom', bottomPercent: 16 }
);
assert.deepEqual(
  getSubtitleVerticalLayout({ aspectRatio: '9:16', framingMode: 'podcast', presetId: 'big_word' }),
  { mode: 'center', topPercent: 47 }
);
assert.deepEqual(
  getSubtitleVerticalLayout({ aspectRatio: '16:9', framingMode: 'gaming', presetId: 'big_word' }),
  { mode: 'center', topPercent: 47 }
);
assert.deepEqual(
  getSubtitleVerticalLayout({ aspectRatio: '9:16', framingMode: 'gaming', gamingLayout: 'cam_bottom', presetId: 'big_word' }),
  { mode: 'bottom', bottomPercent: 27 }
);
assert.deepEqual(
  getSubtitleVerticalLayout({ aspectRatio: '9:16', framingMode: 'dual', presetId: 'big_word' }),
  { mode: 'bottom', bottomPercent: 12 }
);

// Height-proportional cqw scaling
assert.ok(Math.abs(getAspectHeightOverWidth('16:9') - 9 / 16) < 1e-6);
assert.ok(Math.abs(getAspectHeightOverWidth('9:16') - 16 / 9) < 1e-6);
assert.equal(buildHeightScaledFontSize(0.04, '1:1', 1), 'clamp(10.0px, 4.00cqw, 64.0px)');
assert.equal(buildHeightScaledFontSize(0.04, '16:9', 1), 'clamp(10.0px, 2.25cqw, 64.0px)');
assert.ok(getMotionPresetFontSize('big_word', '9:16', 1).includes('16.89cqw'));

console.log('checkSubtitleSync: all assertions passed');
