import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

function resolveExecutable() {
  const cacheRoot = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  const candidates = fs.readdirSync(cacheRoot)
    .filter((name) => name.startsWith('chromium-'))
    .sort()
    .reverse()
    .flatMap((name) => [
      path.join(cacheRoot, name, 'chrome-win64', 'chrome.exe'),
      path.join(cacheRoot, name, 'chrome-win', 'chrome.exe'),
    ]);
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error('chromium not found');
  return found;
}

// 只为截图准备一份临时扩展：把 optional_host_permissions 提为安装即授予，
// 避免自动化无法点击「授权并开启」的权限弹窗。仓库里的源码与正式包都不改。
const src = path.resolve('.output/chrome-mv3');
const stage = path.join(os.tmpdir(), `wm-shot-ext-${Date.now()}`);
fs.cpSync(src, stage, { recursive: true });
const manifestPath = path.join(stage, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
manifest.host_permissions = manifest.optional_host_permissions;
delete manifest.optional_host_permissions;
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

const profile = path.join(os.tmpdir(), `wm-shot-profile-${Date.now()}`);
const outDir = path.resolve('store/screenshots');
const shots = process.argv.slice(2);

const context = await chromium.launchPersistentContext(profile, {
  executablePath: resolveExecutable(),
  headless: true,
  viewport: { width: 1280, height: 800 },
  args: [
    `--disable-extensions-except=${stage}`,
    `--load-extension=${stage}`,
    '--no-first-run',
    '--no-default-browser-check',
  ],
});

let worker = context.serviceWorkers().find((w) => w.url().includes('background.js'));
if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 30_000 });
const extensionId = new URL(worker.url()).host;
console.log('extension id:', extensionId);

const page = await context.newPage();
await page.setViewportSize({ width: 1280, height: 800 });
const errors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text());
});

await page.goto(`chrome-extension://${extensionId}/manager.html#/discover`, { waitUntil: 'domcontentloaded' });
// 等推荐流真正出现带标题的条目（首次会自动挑源并抓取一轮）
const started = Date.now();
try {
  await page.waitForSelector('[data-recommendation-cover], .article-title', { timeout: 150_000 });
} catch (error) {
  console.log('wait failed:', error.message);
}
// 在「你关心的内容」里补几个真实关心的关键词（等价于用户手动添加），
// 让截图里的画像与推荐是「有据可查」的，而不是空白状态。
const keywords = (process.env.WM_SHOT_KEYWORDS || '').split(',').map((s) => s.trim()).filter(Boolean);
if (keywords.length) {
  const input = page.getByPlaceholder(/例如/).first();
  for (const keyword of keywords) {
    await input.fill(keyword).catch(() => {});
    await input.press('Enter').catch(() => {});
    await page.waitForTimeout(1200);
  }
  console.log('added interests:', keywords.join(' / '));
  await page.waitForTimeout(8000);
}
for (let i = 0; i < 60; i += 1) {
  const count = await page.locator('.article-title').count();
  const covers = await page.locator('[data-recommendation-cover]').count();
  if (count > 0 && covers > 0) {
    console.log(`items=${count} covers=${covers} after ${Math.round((Date.now() - started) / 1000)}s`);
    break;
  }
  await page.waitForTimeout(3000);
}
console.log('items:', await page.locator('.article-title').count(), 'covers:', await page.locator('[data-recommendation-cover]').count());
console.log('console errors:', errors.slice(0, 5));

const name = shots[0] || '07-discover.png';
await page.waitForTimeout(2500);
await page.screenshot({ path: path.join(outDir, name) });
console.log('saved', path.join(outDir, name));

// 文档用的多宽度截图（docs/screenshots）。原「订阅来源」tab 已并入「关注与订阅」，
// 所以这里把「推荐内容」与「关注与订阅」两页一起重抓，替换已失效的 discover-sources-*。
if (process.argv.includes('--docs-set')) {
  const sizes = [
    { width: 1280, height: 800 },
    { width: 1440, height: 960 },
    { width: 1920, height: 1080 },
  ];
  const docsDir = path.resolve('docs/screenshots');
  for (const size of sizes) {
    await page.setViewportSize(size);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: path.join(docsDir, `discover-${size.width}.png`) });
    console.log('saved docs discover', size.width);
  }
  const followingTab = page.getByRole('tab', { name: /关注与订阅|Following/i }).first();
  if (await followingTab.count()) {
    await followingTab.click().catch(() => {});
    await page.waitForTimeout(2500);
    for (const size of sizes) {
      await page.setViewportSize(size);
      await page.waitForTimeout(1200);
      await page.screenshot({ path: path.join(docsDir, `discover-following-${size.width}.png`) });
      console.log('saved docs following', size.width);
    }
  }
}

// 顺手把卡片视图与今日简报也抓一张，供挑选
if (process.argv.includes('--all')) {
  const gridBtn = page.getByRole('button', { name: /卡片|Card/i }).first();
  if (await gridBtn.count()) {
    await gridBtn.click().catch(() => {});
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(outDir, '07-discover-grid.png') });
    console.log('saved grid');
  }
  await page.goto(`chrome-extension://${extensionId}/manager.html#/dashboard`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: path.join(outDir, '01-dashboard-new.png') });
  console.log('saved dashboard');
}

await context.close();
