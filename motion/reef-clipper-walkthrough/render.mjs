/* K02 Reef Clipper render. node render.mjs qc [t1,t2,...] | preview | final
 * Deterministic seek (window.FILM.seek) -> Chrome screenshot -> FFmpeg.
 * PLAYWRIGHT_MODULE / CHROME_PATH may override the defaults. */
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const root = path.dirname(fileURLToPath(import.meta.url));
const mode = process.argv[2] || 'qc';
const installed = path.join(process.env.USERPROFILE || '', '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const modulePath = process.env.PLAYWRIGHT_MODULE || (existsSync(installed) ? pathToFileURL(installed).href : 'playwright');
const { chromium } = await import(modulePath);
const out = path.join(root, 'output'); await mkdir(path.join(out, 'qc'), { recursive: true });
const scale = mode === 'preview' ? 0.5 : 1, fps = mode === 'preview' ? 30 : 60, DUR = 20;
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
  args: ['--allow-file-access-from-files', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--force-color-profile=srgb'] });
let ffmpeg;
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: scale });
  const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
  await page.waitForFunction(() => window.FILM?.ready, { timeout: 60000 });
  const frame = async t => { await page.evaluate(tt => window.FILM.seek(tt), t); return page.screenshot({ type: 'png' }); };
  if (mode === 'qc') {
    const times = (process.argv[3] || '0.5,1.5,2.6,3.6,4.4,5.3,6.6,7.3,8.0,8.9,9.9,11.3,12.2,13.7,14.5,15.5,16.8,17.7,18.3,19.6').split(',').map(Number);
    for (const t of times) await writeFile(path.join(out, 'qc', `qc-${t.toFixed(2)}.png`), await frame(t));
    console.log(JSON.stringify({ errors, times }));
  } else {
    const target = path.join(out, mode === 'final' ? 'K02-Reef-Clipper.mp4' : 'K02-preview-30fps.mp4');
    const audio = path.join(root, 'audio', 'mix.wav');
    const args = ['-y', '-hide_banner', '-loglevel', 'warning', '-f', 'image2pipe', '-framerate', String(fps), '-vcodec', 'png', '-i', 'pipe:0'];
    if (existsSync(audio)) args.push('-i', audio, '-map', '0:v:0', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
    args.push('-c:v', 'libx264', '-preset', mode === 'final' ? 'slow' : 'fast', '-crf', mode === 'final' ? '16' : '22', '-pix_fmt', 'yuv420p',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-r', String(fps), '-g', String(fps), '-t', String(DUR), '-movflags', '+faststart', target);
    ffmpeg = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
    let log = ''; ffmpeg.stderr.on('data', b => log += b.toString()); const done = once(ffmpeg, 'close'); ffmpeg.stdin.on('error', () => {});
    const total = DUR * fps, t0 = Date.now();
    for (let i = 0; i < total; i++) {
      const png = await frame(i / fps);
      if (!ffmpeg.stdin.write(png)) await once(ffmpeg.stdin, 'drain');
      if (i % fps === 0) console.log(`${mode}: ${i}/${total} frames, ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
    ffmpeg.stdin.end(); const [code] = await done; if (code !== 0) throw Error(log);
    if (errors.length) throw Error(errors.join('\n'));
    console.log(`DONE: ${target}`);
  }
} finally { await browser.close(); if (ffmpeg && ffmpeg.exitCode === null) ffmpeg.kill(); }
