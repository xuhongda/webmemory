import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';

const root = path.resolve(import.meta.dirname, '../..');
const pageUrl = 'file:///' + path.join(root, 'video', 'animation', 'index.html').replace(/\\/g, '/');
const audioPath = path.join(root, 'video', 'assets', 'soundtrack.wav');
const outDir = path.join(root, 'video', 'out');
const outPath = path.join(outDir, 'WebMemory-1.0.0-promo-1080x1920.mp4');
fs.mkdirSync(outDir, { recursive: true });

const ffmpegPath = process.env.FFMPEG_PATH
  || 'C:/Users/xuhon/AppData/Local/Temp/wm-video-tools/node_modules/@ffmpeg-installer/win32-x64/ffmpeg.exe';
if (!fs.existsSync(ffmpegPath)) throw new Error(`ffmpeg not found: ${ffmpegPath}`);
if (!fs.existsSync(audioPath)) throw new Error(`soundtrack not found: ${audioPath}`);

function resolveChromium() {
  const cacheRoot = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  const dirs = fs.readdirSync(cacheRoot).filter((name) => name.startsWith('chromium-')).sort().reverse();
  for (const dir of dirs) {
    for (const candidate of [
      path.join(cacheRoot, dir, 'chrome-win64', 'chrome.exe'),
      path.join(cacheRoot, dir, 'chrome-win', 'chrome.exe'),
    ]) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  throw new Error('Chromium not found');
}

const browser = await chromium.launch({
  executablePath: resolveChromium(),
  headless: true,
  args: ['--no-sandbox', '--disable-background-networking', '--force-color-profile=srgb', '--hide-scrollbars'],
});

let ffmpeg;
try {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  const pageErrors = [];
  page.on('pageerror', (err) => { pageErrors.push(err.message); console.error('[pageerror]', err.message); });
  await page.goto(pageUrl, { waitUntil: 'load' });
  const info = await page.evaluate(() => window.__ready);
  const duration = await page.evaluate(() => window.__DURATION);
  const fps = await page.evaluate(() => window.__FPS);
  const totalFrames = Math.round(duration * fps);
  console.log('ready:', JSON.stringify(info), `duration=${duration}s fps=${fps} frames=${totalFrames}`);
  if (info.incomplete && info.incomplete.length) throw new Error('incomplete images: ' + info.incomplete.join(', '));

  ffmpeg = spawn(ffmpegPath, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
    '-i', audioPath,
    '-map', '0:v:0', '-map', '1:a:0',
    '-vf', 'format=yuv420p',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-profile:v', 'high', '-level', '4.2',
    '-r', String(fps), '-g', String(fps * 2),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
    '-t', String(duration), '-movflags', '+faststart',
    outPath,
  ], { stdio: ['pipe', 'ignore', 'pipe'] });
  let ffErr = '';
  ffmpeg.stderr.on('data', (d) => { ffErr += d.toString(); });
  ffmpeg.stdin.on('error', () => undefined);

  const started = Date.now();
  for (let i = 0; i < totalFrames; i++) {
    const t = i / fps;
    await page.evaluate((time) => {
      window.__render(time);
      return new Promise((resolve) => requestAnimationFrame(() => resolve()));
    }, t);
    const buf = await page.screenshot({ type: 'png' });
    if (!ffmpeg.stdin.write(buf)) await once(ffmpeg.stdin, 'drain');
    if (i % 90 === 0 || i === totalFrames - 1) {
      const elapsed = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`frame ${i + 1}/${totalFrames} t=${t.toFixed(2)}s elapsed=${elapsed}s`);
    }
  }
  ffmpeg.stdin.end();
  const [code] = await once(ffmpeg, 'close');
  if (code !== 0) throw new Error(`ffmpeg exited with code ${code}\n${ffErr}`);
  if (pageErrors.length) throw new Error('page errors: ' + pageErrors.join(' | '));
  const stat = fs.statSync(outPath);
  console.log(`done: ${outPath} (${(stat.size / 1024 / 1024).toFixed(2)} MB) in ${((Date.now() - started) / 1000).toFixed(1)}s`);
} catch (err) {
  if (ffmpeg && ffmpeg.exitCode === null) ffmpeg.kill();
  console.error(err);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => undefined);
}
