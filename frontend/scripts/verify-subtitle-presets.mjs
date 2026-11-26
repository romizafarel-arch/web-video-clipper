import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const server = await createServer({
  root: new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

try {
  const { TEXT_PRESETS } = await server.ssrLoadModule('/src/lib/textPresets.ts');
  const { LiveSubtitleOverlay } = await server.ssrLoadModule('/src/components/LiveSubtitleOverlay.tsx');

  const sampleText = 'KONTEN VIRAL HARI INI';
  const legacyStyles = [
    'karaoke', 'kinetic', 'classic', 'clean', 'minimal',
    'hormozi_emerald', 'hormozi_fire', 'vox_cinema', 'ali_cyan', 'aesthetic_warm', 'mrbeast_yellow',
  ];

  const stripTags = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

  for (const preset of TEXT_PRESETS) {
    for (const isPlaying of [false, true]) {
      const html = renderToStaticMarkup(
        React.createElement(LiveSubtitleOverlay, {
          style: preset.id,
          text: sampleText,
          currentTime: 1.2,
          duration: 6,
          isPlaying,
        })
      );
      const visible = stripTags(html);
      assert.ok(
        visible.length > 0 && /konten|viral|hari|ini/i.test(visible),
        `Preset "${preset.id}" (isPlaying=${isPlaying}) rendered empty preview: ${html}`
      );
    }
  }

  for (const legacy of legacyStyles) {
    const html = renderToStaticMarkup(
      React.createElement(LiveSubtitleOverlay, {
        style: legacy,
        text: sampleText,
        currentTime: 1.2,
        duration: 6,
        isPlaying: true,
      })
    );
    assert.ok(
      /konten|viral|hari|ini/i.test(stripTags(html)),
      `Legacy style "${legacy}" rendered empty preview`
    );
  }

  const noneHtml = renderToStaticMarkup(
    React.createElement(LiveSubtitleOverlay, {
      style: 'none',
      text: sampleText,
      isPlaying: true,
    })
  );
  assert.equal(noneHtml, '', 'style="none" must render nothing');

  const unknownHtml = renderToStaticMarkup(
    React.createElement(LiveSubtitleOverlay, {
      style: 'future_unregistered_preset',
      text: sampleText,
      isPlaying: true,
    })
  );
  assert.ok(
    /konten|viral|hari|ini/i.test(stripTags(unknownHtml)),
    'Unknown preset style must fall back to visible subtitle text'
  );

  console.log(`PASS: ${TEXT_PRESETS.length} presets + ${legacyStyles.length} legacy aliases + none + fallback verified.`);
} finally {
  await server.close();
}
