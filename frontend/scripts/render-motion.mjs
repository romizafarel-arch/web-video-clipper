import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundle } from '@remotion/bundler';
import { makeCancelSignal, renderMedia, renderStill, selectComposition } from '@remotion/renderer';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(FRONTEND_DIR, '..');
const REMOTION_DIR = path.join(FRONTEND_DIR, 'src', 'remotion');
const ENTRY_POINT = path.join(REMOTION_DIR, 'index.ts');
const CACHE_ROOT = path.join(FRONTEND_DIR, '.remotion-bundle');

function findCachedChromeShell(rootDir) {
  const base = path.join(rootDir, 'node_modules', '.remotion', 'chrome-headless-shell');
  if (!fs.existsSync(base)) return null;
  const stack = [base];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.name === 'chrome-headless-shell.exe' || entry.name === 'chrome-headless-shell') {
        return full;
      }
    }
  }
  return null;
}

function resolveBrowserExecutable() {
  if (process.env.REMOTION_BROWSER_EXECUTABLE && fs.existsSync(process.env.REMOTION_BROWSER_EXECUTABLE)) {
    return process.env.REMOTION_BROWSER_EXECUTABLE;
  }
  const cached =
    findCachedChromeShell(REPO_ROOT) ||
    findCachedChromeShell(FRONTEND_DIR) ||
    findCachedChromeShell(path.join(REPO_ROOT, 'motion', 'remotion-prototype'));
  if (cached) return cached;
  const systemCandidates = [
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ];
  for (const candidate of systemCandidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = 'true';
      }
    }
  }
  return args;
}

function hashDirectory(dir) {
  const hash = crypto.createHash('sha256');
  const walk = (cur) => {
    const entries = fs.readdirSync(cur, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        hash.update(path.relative(dir, full));
        hash.update(fs.readFileSync(full));
      }
    }
  };
  walk(dir);
  return hash.digest('hex').slice(0, 16);
}

async function getCachedBundle() {
  const sourceHash = hashDirectory(REMOTION_DIR);
  const targetDir = path.join(CACHE_ROOT, sourceHash);
  const marker = path.join(targetDir, 'index.html');
  if (fs.existsSync(marker)) {
    console.log(`BUNDLE_CACHE_HIT ${sourceHash}`);
    return targetDir;
  }
  fs.mkdirSync(CACHE_ROOT, { recursive: true });
  console.log(`BUNDLE_BUILD_START ${sourceHash}`);
  const outDir = await bundle({
    entryPoint: ENTRY_POINT,
    outDir: targetDir,
  });
  console.log(`BUNDLE_BUILD_DONE ${sourceHash}`);
  return outDir;
}

const MIME_BY_EXT = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function startLocalMediaServer(fileMap) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const corsHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Range',
      };
      if (req.method === 'OPTIONS') {
        res.writeHead(204, corsHeaders);
        res.end();
        return;
      }
      const key = decodeURIComponent((req.url || '').split('?')[0].replace(/^\/+/, ''));
      const filePath = fileMap.get(key);
      if (!filePath || !fs.existsSync(filePath)) {
        res.writeHead(404, corsHeaders);
        res.end('Not found');
        return;
      }
      const stat = fs.statSync(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
      const range = req.headers.range;

      if (range) {
        const match = /bytes=(\d+)-(\d*)/.exec(range);
        const start = match ? parseInt(match[1], 10) : 0;
        const end = match && match[2] ? Math.min(parseInt(match[2], 10), stat.size - 1) : stat.size - 1;
        res.writeHead(206, {
          ...corsHeaders,
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Type': contentType,
        });
        fs.createReadStream(filePath, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          ...corsHeaders,
          'Content-Length': stat.size,
          'Content-Type': contentType,
          'Accept-Ranges': 'bytes',
        });
        fs.createReadStream(filePath).pipe(res);
      }
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function prepareInputProps(rawProps) {
  const fileMap = new Map();
  const props = structuredClone(rawProps);
  let serverHandle = null;

  const registerLocalFile = (candidate) => {
    if (!candidate || /^https?:\/\//i.test(candidate)) return candidate;
    const resolved = path.resolve(candidate);
    if (!fs.existsSync(resolved)) return candidate;
    const token = `asset_${fileMap.size}_${path.basename(resolved)}`;
    fileMap.set(token, resolved);
    return `__LOCAL_ASSET__/${token}`;
  };

  props.videoSrc = registerLocalFile(props.videoSrc);
  if (props.foregroundMaskVideoSrc) {
    props.foregroundMaskVideoSrc = registerLocalFile(props.foregroundMaskVideoSrc);
  }
  if (props.sfxWhooshSrc) {
    props.sfxWhooshSrc = registerLocalFile(props.sfxWhooshSrc);
  }
  if (props.sfxPopSrc) {
    props.sfxPopSrc = registerLocalFile(props.sfxPopSrc);
  }
  if (Array.isArray(props.beats)) {
    for (const beat of props.beats) {
      if (!Array.isArray(beat.words)) continue;
      for (const word of beat.words) {
        if (word.fx && word.fx.imageUrl) {
          word.fx.imageUrl = registerLocalFile(word.fx.imageUrl);
        }
      }
    }
  }

  if (fileMap.size > 0) {
    serverHandle = await startLocalMediaServer(fileMap);
    const baseUrl = `http://127.0.0.1:${serverHandle.port}`;
    const rewrite = (val) =>
      typeof val === 'string' && val.startsWith('__LOCAL_ASSET__/')
        ? `${baseUrl}/${val.slice('__LOCAL_ASSET__/'.length)}`
        : val;
    props.videoSrc = rewrite(props.videoSrc);
    if (props.foregroundMaskVideoSrc) {
      props.foregroundMaskVideoSrc = rewrite(props.foregroundMaskVideoSrc);
    }
    if (props.sfxWhooshSrc) {
      props.sfxWhooshSrc = rewrite(props.sfxWhooshSrc);
    }
    if (props.sfxPopSrc) {
      props.sfxPopSrc = rewrite(props.sfxPopSrc);
    }
    if (Array.isArray(props.beats)) {
      for (const beat of props.beats) {
        if (!Array.isArray(beat.words)) continue;
        for (const word of beat.words) {
          if (word.fx && word.fx.imageUrl) {
            word.fx.imageUrl = rewrite(word.fx.imageUrl);
          }
        }
      }
    }
  }

  return { props, serverHandle };
}

function resolveEvenScale(width, height, rawScale) {
  if (!Number.isFinite(rawScale) || rawScale <= 0) return 1;
  const isEvenInt = (v) => Number.isInteger(v) && v >= 2 && v % 2 === 0;
  if (isEvenInt(width * rawScale) && isEvenInt(height * rawScale)) return rawScale;
  const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
  const halfGcd = gcd(Math.floor(width / 2), Math.floor(height / 2));
  if (halfGcd > 1) {
    const k = Math.max(1, Math.min(halfGcd, Math.round(rawScale * halfGcd)));
    const snapped = k / halfGcd;
    if (isEvenInt(width * snapped) && isEvenInt(height * snapped)) return snapped;
  }
  return 1;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.props || !args.out) {
    console.error('Usage: node render-motion.mjs --props <spec.json> --out <out.mp4|dir> [--scale 1] [--frames 45,195] [--concurrency 2]');
    process.exit(2);
  }

  const rawProps = JSON.parse(fs.readFileSync(path.resolve(args.props), 'utf8'));
  const scale = args.scale ? Number(args.scale) : 1;
  const concurrency = args.concurrency ? Number(args.concurrency) : undefined;
  const framesArg = args.frames ? args.frames.split(',').map((n) => parseInt(n.trim(), 10)).filter((n) => Number.isFinite(n)) : null;

  const { props, serverHandle } = await prepareInputProps(rawProps);
  const { cancelSignal, cancel } = makeCancelSignal();
  const handleStop = () => cancel();
  process.on('SIGINT', handleStop);
  process.on('SIGTERM', handleStop);

  try {
    const serveUrl = await getCachedBundle();
    const browserExecutable = resolveBrowserExecutable();
    const compositionId =
      args.composition ||
      (props.version === 2 || Array.isArray(props.scenes)
        ? 'HybridMotionClip'
        : 'KineticMotionClip');
    const composition = await selectComposition({
      serveUrl,
      id: compositionId,
      inputProps: props,
      browserExecutable,
    });
    const safeScale = resolveEvenScale(composition.width, composition.height, scale);

    if (framesArg && framesArg.length > 0) {
      const outDir = path.resolve(args.out);
      fs.mkdirSync(outDir, { recursive: true });
      for (const frame of framesArg) {
        const outPath = path.join(outDir, `frame-${String(frame).padStart(4, '0')}.jpeg`);
        await renderStill({
          composition,
          serveUrl,
          output: outPath,
          frame,
          imageFormat: 'jpeg',
          jpegQuality: 90,
          scale: safeScale,
          inputProps: props,
          browserExecutable,
        });
        console.log(`STILL_DONE ${frame} ${outPath}`);
      }
      return;
    }

    const outPath = path.resolve(args.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    let lastPct = -1;

    await renderMedia({
      composition,
      serveUrl,
      codec: 'h264',
      crf: 20,
      imageFormat: 'jpeg',
      jpegQuality: 85,
      scale: safeScale,
      concurrency,
      outputLocation: outPath,
      inputProps: props,
      browserExecutable,
      cancelSignal,
      onProgress: ({ renderedFrames, progress }) => {
        const pct = Math.round(progress * 100);
        if (pct !== lastPct) {
          lastPct = pct;
          console.log(`PROGRESS ${renderedFrames} ${composition.durationInFrames} ${pct}`);
        }
      },
    });
    console.log(`RENDER_DONE ${outPath}`);
  } finally {
    process.off('SIGINT', handleStop);
    process.off('SIGTERM', handleStop);
    if (serverHandle) {
      serverHandle.server.close();
    }
  }
}

main().catch((err) => {
  console.error(err?.stack || String(err));
  process.exit(1);
});
