import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const root = path.resolve(import.meta.dirname, '../..');
const pageUrl = 'file:///' + path.join(root, 'video', 'animation', 'index.html').replace(/\\/g, '/');
const outDir = path.join(root, 'video', 'previews');
fs.mkdirSync(outDir, { recursive: true });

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

const defaults = [0.6, 1.6, 2.4, 3.5, 4.5, 5.6, 6.7, 7.1, 8.9, 10.2, 11.2, 13.3, 14.8, 15.3, 16.9, 17.6, 19.2, 20.7, 22.3, 23.2, 24.9, 25.7, 27.3, 28.4, 29.5, 30.8, 32.0, 33.7, 36.4, 39.8, 40.8, 42.3];
const times = process.argv.slice(2).map(Number).filter((n) => Number.isFinite(n));
const list = times.length ? times : defaults;

const browser = await chromium.launch({
  executablePath: resolveChromium(),
  headless: true,
  args: ['--no-sandbox', '--disable-background-networking', '--force-color-profile=srgb'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  page.on('pageerror', (err) => console.error('[pageerror]', err.message));
  page.on('console', (msg) => { if (msg.type() === 'error') console.error('[console]', msg.text()); });
  await page.goto(pageUrl, { waitUntil: 'load' });
  const info = await page.evaluate(() => window.__ready);
  console.log('ready:', JSON.stringify(info));
  for (const t of list) {
    await page.evaluate((time) => {
      window.__render(time);
      return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, t);
    const name = `t_${t.toFixed(2).padStart(5, '0')}.png`;
    await page.screenshot({ path: path.join(outDir, name), type: 'png' });
    console.log('shot', name);
  }
} finally {
  await browser.close().catch(() => undefined);
}
