import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { ZipReader, BlobReader, TextWriter, configure } from '@zip.js/zip.js';

configure({ useWebWorkers: false });

// 自动化测试通过 CDP 模拟标签切换，不产生物理键鼠输入；若用户本身超过 60 秒未动键鼠，
// OS 级 chrome.idle.queryState 会返回 idle。在测试 Service Worker 内模拟 active 空闲态，
// 其余窗口焦点解析、分段计时与 IndexedDB 入账仍走完整产品代码。
async function mockIdleActiveForTest(context) {
  const worker = context.serviceWorkers().find((w) => w.url().includes('background.js'));
  if (worker) {
    await worker.evaluate(() => {
      chrome.idle.queryState = () => Promise.resolve('active');
    });
  }
}

// 仅测试环境使用：Windows 前台窗口锁会拦截后台自动化抢焦点，导致 getLastFocused().focused 偶发为 false。
async function mockFocusedWindowForDwellTest(context) {
  await mockIdleActiveForTest(context);
  const worker = context.serviceWorkers().find((w) => w.url().includes('background.js'));
  if (!worker) return;
  await worker.evaluate(() => {
    if (globalThis.__origGetLastFocusedForDwellTest) return;
    const orig = chrome.windows.getLastFocused.bind(chrome.windows);
    globalThis.__origGetLastFocusedForDwellTest = orig;
    chrome.windows.getLastFocused = async (...args) => {
      const win = await orig(...args);
      return win ? { ...win, focused: true } : win;
    };
  });
}

async function restoreWindowFocusAfterDwellTest(context) {
  const worker = context.serviceWorkers().find((w) => w.url().includes('background.js'));
  if (!worker) return;
  await worker.evaluate(() => {
    if (globalThis.__origGetLastFocusedForDwellTest) {
      chrome.windows.getLastFocused = globalThis.__origGetLastFocusedForDwellTest;
      delete globalThis.__origGetLastFocusedForDwellTest;
    }
  });
}

const browserLabel = process.env.BROWSER_EXECUTABLE ? 'custom-browser' : 'chromium';
const extensionPath = path.resolve(process.env.EXTENSION_PATH || '.output/chrome-mv3');
const manifestPath = path.join(extensionPath, 'manifest.json');
if (!fs.existsSync(manifestPath)) {
  throw new Error(`未找到 ${extensionPath} 构建产物，请先运行 npm run build。`);
}

function resolveExecutable() {
  if (process.env.BROWSER_EXECUTABLE && fs.existsSync(process.env.BROWSER_EXECUTABLE)) return process.env.BROWSER_EXECUTABLE;
  const cacheRoot = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  if (fs.existsSync(cacheRoot)) {
    const candidates = fs.readdirSync(cacheRoot)
      .filter((name) => name.startsWith('chromium-'))
      .sort()
      .reverse()
      .flatMap((name) => [
        path.join(cacheRoot, name, 'chrome-win64', 'chrome.exe'),
        path.join(cacheRoot, name, 'chrome-win', 'chrome.exe'),
      ]);
    const found = candidates.find((candidate) => fs.existsSync(candidate));
    if (found) return found;
  }
  throw new Error('未找到本机 Playwright Chromium。可运行 node node_modules/playwright-core/cli.js install chromium，或通过 BROWSER_EXECUTABLE 指定浏览器路径。');
}

function startServer() {
  let watchVersion = 1;
  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url || '/', 'http://localhost');
    const slug = parsed.pathname.replace(/^\//, '') || 'home';
    if (slug === '__set-watch-version') {
      watchVersion = Number(parsed.searchParams.get('v') || 2);
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('ok');
      return;
    }
    if (slug === 'watch-page') {
      const extra = watchVersion >= 2 ? '<p>重大更新段落：全新发布的索引引擎现已开放测试。</p>' : '';
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Watched Live Page</title></head><body><article><p>稳定的正文第一段，供基准对比与持续监控使用。</p>${extra}</article></body></html>`);
      return;
    }
    if (slug === 'feed.xml') {
      const port = server.address().port;
      res.writeHead(200, { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': 'no-store' });
      res.end(`<?xml version="1.0"?><rss><channel><title>本地测试订阅源</title><item><title>Alpha Memory 本地检索深度解析</title><link>http://content.test:${port}/discovery-match-1</link><description>Alpha 与 Memory 延伸内容</description><pubDate>${new Date().toUTCString()}</pubDate></item><item><title>完全无关的烘焙点心制作流程</title><link>http://content.test:${port}/discovery-cooking</link><description>面粉与烤箱</description></item></channel></rss>`);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html><html><head><meta charset="utf-8"><title>${slug}-Title-${slug}</title></head><body><h1>${slug}</h1></body></html>`);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ server, port: address.port });
    });
  });
}

async function writeSetting(page, key, value) {
  await page.evaluate(
    ({ settingKey, settingValue }) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('WebMemoryDB');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('settings', 'readwrite');
          const store = tx.objectStore('settings');
          const lookup = store.index('key').get(settingKey);
          lookup.onsuccess = () => {
            const existing = lookup.result;
            store.put(existing ? { ...existing, value: settingValue } : { key: settingKey, value: settingValue });
          };
          lookup.onerror = () => reject(lookup.error);
          tx.oncomplete = () => {
            db.close();
            resolve(null);
          };
          tx.onerror = () => {
            db.close();
            reject(tx.error);
          };
        };
      }),
    { settingKey: key, settingValue: value },
  );
}

async function readHistoryRecords(page) {
  return page.evaluate(async () => {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('WebMemoryDB');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('history', 'readonly');
        const getAll = tx.objectStore('history').getAll();
        getAll.onsuccess = () => {
          resolve(getAll.result);
          db.close();
        };
        getAll.onerror = () => reject(getAll.error);
      };
    });
  });
}

async function waitForCondition(fn, description, timeoutMs = 15_000) {
  const start = Date.now();
  let lastError;
  while (Date.now() - start < timeoutMs) {
    try {
      if (await fn()) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`等待超时：${description}${lastError ? ` (${lastError.message})` : ''}`);
}

async function visitAndWaitClose(context, url) {
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(250);
  await page.close();
}

async function deleteHistoryByText(managerPage, text) {
  await managerPage.goto(`${managerUrl}#/history`);
  await managerPage.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout: 15_000 });
  const article = managerPage.locator('article').filter({ hasText: text }).first();
  await article.getByRole('button', { name: '删除此条记录' }).click();
  const dialog = managerPage.getByRole('dialog');
  await dialog.getByRole('button', { name: '删除', exact: true }).click();
  await dialog.waitFor({ state: 'hidden', timeout: 10_000 });
}

let managerUrl = '';
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `webmemory-e2e-${browserLabel}-`));
const userDataDir = path.join(tempRoot, 'profile');
const downloadDir = path.join(tempRoot, 'downloads');
fs.mkdirSync(downloadDir, { recursive: true });

const { server, port } = await startServer();
let context;
const pageErrors = [];

try {
  console.log(`\n[E2E:${browserLabel}] Launching ${resolveExecutable()} with isolated profile...`);
  context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: resolveExecutable(),
    headless: process.env.E2E_HEADLESS === '1',
    acceptDownloads: true,
    locale: 'zh-CN',
    ignoreDefaultArgs: ['--disable-extensions'],
    viewport: { width: 1440, height: 960 },
    args: [
      '--lang=zh-CN',
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      '--no-first-run',
      '--no-proxy-server',
      '--no-default-browser-check',
      '--disable-sync',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-features=msEdgeSidebarV2,msRewards,DisableLoadExtensionCommandLineSwitch',
      '--enable-unsafe-extension-debugging',
      '--remote-debugging-port=0',
      '--window-position=0,0',
      '--auto-grant-extension-permissions',
      '--host-resolver-rules=MAP webmemory.test 127.0.0.1, MAP excluded.test 127.0.0.1, MAP content.test 127.0.0.1',
    ],
  });

  let extensionId = '';
  const workerDeadline = Date.now() + 25_000;
  while (!extensionId && Date.now() < workerDeadline) {
    for (const worker of context.serviceWorkers()) {
      if (!worker.url().startsWith('chrome-extension://')) continue;
      try {
        const name = await worker.evaluate(() => chrome.runtime?.getManifest?.().name);
        if (name === 'WebMemory') {
          extensionId = new URL(worker.url()).host;
          break;
        }
      } catch {
        // Worker may be restarting.
      }
    }
    if (!extensionId) await new Promise((resolve) => setTimeout(resolve, 300));
  }

  // 新版正式版 Chrome（如 Chrome 159）屏蔽了 --load-extension 命令行加载；
  // 回退到浏览器根 CDP 会话的 Extensions.loadUnpacked 接口（等同开发者模式点击“加载未打包的扩展程序”）。
  if (!extensionId && process.env.E2E_CDP_LOAD === '1') {
    try {
      const portFile = fs.readFileSync(path.join(userDataDir, 'DevToolsActivePort'), 'utf8').split('\n');
      const wsUrl = `ws://127.0.0.1:${portFile[0].trim()}${portFile[1].trim()}`;
      const browser = await chromium.connectOverCDP(wsUrl);
      const session = await browser.newBrowserCDPSession();
      const loaded = await session.send('Extensions.loadUnpacked', { path: path.resolve(extensionPath) });
      void browser;
      if (loaded?.id) {
        extensionId = loaded.id;
        managerUrl = `chrome-extension://${extensionId}/manager.html`;
        const wakePage = await context.newPage();
        await wakePage.goto(`${managerUrl}#/dashboard`, { waitUntil: 'domcontentloaded', timeout: 20_000 });
        await wakePage.evaluate(() => new Promise((resolve) => chrome.runtime.sendMessage({ type: 'WEBMEMORY_SETTINGS_CHANGED' }, () => resolve(null))));
        await wakePage.waitForTimeout(800);
        await wakePage.close();
      }
    } catch (error) {
      console.log('[E2E] CDP fallback loadUnpacked failed:', error instanceof Error ? error.message : String(error));
    }
  }
  assert.ok(extensionId, '未找到 WebMemory Manifest V3 Service Worker，扩展可能未成功加载');
  console.log(`[E2E:${browserLabel}] Loaded extension id: ${extensionId}`);

  managerUrl = `chrome-extension://${extensionId}/manager.html`;
  const managerPage = await context.newPage();
  managerPage.on('pageerror', (error) => {
    pageErrors.push(error.message);
    console.error('[manager-pageerror]', error.message, error.stack);
  });
  managerPage.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') console.log('[manager-console]', msg.type(), msg.text());
  });
  await managerPage.goto(`${managerUrl}#/dashboard`, { waitUntil: 'networkidle' });
  await managerPage.getByRole('heading', { name: '我的记忆' }).waitFor({ state: 'visible' });
  assert.equal(await managerPage.locator('nav a').count(), 3, '左侧导航应收敛为 3 个高频内容入口');
  assert.equal(await managerPage.getByRole('link', { name: '设置' }).count(), 1, '低频设置入口应放在顶栏右侧');
  assert.equal(await managerPage.locator('nav a').filter({ hasText: '全文搜索' }).count(), 0, '全文搜索不再占用侧边栏入口');
  assert.equal(await managerPage.locator('nav a').filter({ hasText: '备份' }).count(), 0, '备份恢复不再单独占用侧边栏入口');

  const alphaUrl = `http://webmemory.test:${port}/alpha-memory`;
  const betaUrl = `http://webmemory.test:${port}/beta-memory`;
  await visitAndWaitClose(context, alphaUrl);
  await visitAndWaitClose(context, betaUrl);
  await visitAndWaitClose(context, alphaUrl);

  await waitForCondition(async () => {
    const records = await readHistoryRecords(managerPage);
    return records.some((item) => item.url === alphaUrl) && records.some((item) => item.url === betaUrl);
  }, '实时采集 alpha 和 beta 页面');

  const afterVisits = await readHistoryRecords(managerPage);
  const alpha = afterVisits.find((item) => item.url === alphaUrl);

  assert.ok(alpha, '缺少 alpha 记录');
  assert.equal(alpha.domain, 'webmemory.test');
  assert.ok(alpha.visitCount >= 2, `重复访问应合并访问次数，实际为 ${alpha.visitCount}`);
  assert.ok(alpha.title.includes('alpha-memory'), '应记录真实网页标题');
  console.log('[E2E] ✓ chrome.history live capture, title/domain/visitCount and dedupe merge verified');

  // Foreground dwell estimation: keep one tab active, then switch tabs to flush the segment.
  // 通过扩展自身的 chrome.windows.update 定时保持测试窗口聚焦，并用 storage.session 兜底避免 MV3 SW 重启丢失 mock。
  await managerPage.evaluate(async () => {
    const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    if (win?.id !== undefined) await chrome.windows.update(win.id, { focused: true }).catch(() => undefined);
  });
  const dwellUrl = `http://webmemory.test:${port}/dwell-focus`;
  const dwellPage = await context.newPage();
  await dwellPage.goto(dwellUrl, { waitUntil: 'load' });
  await dwellPage.bringToFront();
  await mockFocusedWindowForDwellTest(context);
  await dwellPage.waitForTimeout(3400);
  await mockFocusedWindowForDwellTest(context);
  const switchPage = await context.newPage();
  await switchPage.goto(`http://webmemory.test:${port}/dwell-switch`, { waitUntil: 'load' });
  await switchPage.bringToFront();
  await switchPage.waitForTimeout(800);
  await restoreWindowFocusAfterDwellTest(context);
  await switchPage.close();
  await dwellPage.close();
  await waitForCondition(async () => {
    const records = await readHistoryRecords(managerPage);
    return records.some((item) => item.url === dwellUrl && (item.totalDwellMs ?? 0) >= 2000);
  }, '前台停留时长写入 totalDwellMs');
  console.log('[E2E] ✓ Foreground dwell tracking verified');

  // Dashboard digest, topic cards, insight cards and topic detail modal.
  await managerPage.goto(`${managerUrl}#/dashboard`);
  await managerPage.reload({ waitUntil: 'networkidle' });
  await managerPage.locator('[data-activity-brief]').waitFor({ state: 'visible', timeout: 15_000 });
  await managerPage.locator('[data-interest-shift]').first().waitFor({ state: 'visible', timeout: 15_000 });
  await managerPage.locator('[data-topic-card]').first().waitFor({ state: 'visible', timeout: 20_000 });
  assert.ok((await managerPage.locator('[data-topic-card]').count()) >= 1, '仪表盘应展示至少一个主题卡片');
  assert.ok((await managerPage.locator('[data-insight-type]').count()) >= 1, '仪表盘应展示至少一张推荐卡片');
  await managerPage.locator('[data-topic-card]').first().click();
  const topicDialog = managerPage.getByRole('dialog');
  await topicDialog.getByRole('heading', { name: '主题线索详情' }).waitFor({ state: 'visible', timeout: 10_000 });
  await topicDialog.getByRole('button', { name: '关闭主题详情' }).click();
  await topicDialog.waitFor({ state: 'hidden', timeout: 10_000 });
  console.log('[E2E] ✓ Dashboard digest, topic cards, insight cards and topic detail modal verified');

  // History topic aggregation view.
  await managerPage.goto(`${managerUrl}#/history`);
  await managerPage.getByRole('tab', { name: '按主题聚合' }).click();
  await managerPage.locator('[data-topic-card]').first().waitFor({ state: 'visible', timeout: 15_000 });
  assert.ok((await managerPage.locator('[data-topic-card]').count()) >= 1, '主题聚合视图应展示主题卡片');
  await managerPage.reload({ waitUntil: 'networkidle' });
  await managerPage.locator('[data-topic-card]').first().waitFor({ state: 'visible', timeout: 15_000 });
  console.log('[E2E] ✓ History topic aggregation view verified (including direct reload)');

  // Dashboard keeps the reading summary compact; Discover is a dedicated page.
  await managerPage.goto(`${managerUrl}#/dashboard`);
  await managerPage.locator('[data-activity-brief]').waitFor({ state: 'visible', timeout: 15_000 });
  assert.equal(await managerPage.locator('[data-recommendation-card]').count(), 0, '首页不应铺开外部推荐列表');
  await managerPage.getByRole('link', { name: /为你发现/ }).first().click();
  await managerPage.waitForURL(/#\/discover/, { timeout: 10_000 });
  await managerPage.getByRole('heading', { name: '为你发现' }).waitFor({ state: 'visible', timeout: 15_000 });
  assert.equal(await managerPage.locator('nav a').count(), 3, '左侧导航仍应保持 3 个高频内容入口');
  assert.equal(await managerPage.getByRole('tablist', { name: '为你发现子模块' }).getByRole('tab').count(), 2, '为你发现应只包含推荐内容/关注与订阅两个子入口');
  console.log(`[E2E:${browserLabel}] ✓ Compact Dashboard links cleanly to dedicated Discover page with 2 tabs`);

  const enableDiscoveryBtn = managerPage.locator('[data-action="enable-discovery"]');
  if (await enableDiscoveryBtn.isVisible()) {
    // 关闭自动发现以避免 E2E 访问外部热门源；默认源补位由单测覆盖。
    await writeSetting(managerPage, 'discoveryAutoRefreshEnabled', false);
    await enableDiscoveryBtn.click();
    await enableDiscoveryBtn.waitFor({ state: 'hidden', timeout: 30_000 });
  }

  await managerPage.getByRole('tab', { name: /^关注/ }).click();
  const followInput = managerPage.locator('input[aria-label="添加关注地址"]');
  await followInput.waitFor({ state: 'visible', timeout: 20_000 });
  await followInput.fill(`http://webmemory.test:${port}/feed.xml`);
  await managerPage.locator('[data-action="add-follow"]').click();
  await managerPage.getByText(/已关注「本地测试订阅源」/).waitFor({ state: 'visible', timeout: 30_000 });
  await managerPage.locator('[data-follow-item]').filter({ hasText: '本地测试订阅源' }).first().waitFor({ state: 'visible', timeout: 20_000 });
  console.log(`[E2E:${browserLabel}] ✓ Follow input auto-detected RSS feed and added it to unified follow list`);

  // 候选源合并到「关注与订阅」的添加框下方：不再有独立的「订阅来源」tab。
  const sourceMarket = managerPage.locator('[data-source-market]');
  if (!(await sourceMarket.isVisible())) {
    await managerPage.locator('[data-action="toggle-source-market"]').click();
  }
  await sourceMarket.waitFor({ state: 'visible', timeout: 10_000 });
  assert.ok((await managerPage.locator('[data-source-candidate]').count()) > 0, '候选源面板应列出按兴趣挑出的源');
  await managerPage.locator('[data-action="toggle-source-market"]').click();
  await sourceMarket.waitFor({ state: 'hidden', timeout: 10_000 });
  console.log(`[E2E:${browserLabel}] ✓ Source candidates live inside the follow input instead of a duplicate tab`);

  await managerPage.getByRole('tab', { name: /推荐内容/ }).click();
  await managerPage.getByText('Alpha Memory 本地检索深度解析').first().waitFor({ state: 'visible', timeout: 30_000 });
  assert.equal(await managerPage.getByText('完全无关的烘焙点心制作流程').count(), 0, '无关内容不应进入推荐结果');
  assert.equal(await managerPage.locator('[data-discovery-stat]').count(), 0, '列表头部不应再报数量指标');
  await managerPage.locator('[data-discovery-summary]').waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await managerPage.locator('[data-discovery-meta]').count(), 0, '来源说明默认应收起');
  await managerPage.locator('[data-action="toggle-feed-meta"]').click();
  await managerPage.locator('[data-discovery-sources]').waitFor({ state: 'visible', timeout: 10_000 });
  await managerPage.locator('[data-action="toggle-feed-meta"]').click();
  const alphaCard = managerPage.locator('[data-recommendation-card]').filter({ hasText: 'Alpha Memory 本地检索深度解析' }).first();
  const favoriteBtn = alphaCard.locator('[data-action="toggle-favorite"]');
  assert.equal(await favoriteBtn.getAttribute('data-favorite'), 'false', '推荐卡片初始应未收藏');
  await favoriteBtn.click();
  await waitForCondition(async () => (await favoriteBtn.getAttribute('data-favorite')) === 'true', '收藏推荐内容');
  await managerPage.locator('[data-action="set-list-view"]').click();
  await waitForCondition(async () => (await managerPage.locator('[data-action="set-list-view"]').getAttribute('aria-pressed')) === 'true', '切换为列表视图');
  await managerPage.reload({ waitUntil: 'networkidle' });
  await managerPage.getByRole('heading', { name: '为你发现' }).waitFor({ state: 'visible', timeout: 15_000 });
  await managerPage.locator('[data-recommendation-card]').filter({ hasText: 'Alpha Memory 本地检索深度解析' }).first().waitFor({ state: 'visible', timeout: 30_000 });
  await waitForCondition(async () => (await managerPage.locator('[data-action="set-list-view"]').getAttribute('aria-pressed')) === 'true', '列表视图偏好刷新后保留');
  assert.equal(
    await managerPage.locator('[data-recommendation-card]').filter({ hasText: 'Alpha Memory 本地检索深度解析' }).first().locator('[data-action="toggle-favorite"]').getAttribute('data-favorite'),
    'true',
    '收藏状态刷新后应保留',
  );
  console.log(`[E2E:${browserLabel}] ✓ RSS discovery scored relevant items, stats/favorites/view preference persisted`);

  // 兴趣编辑必须位于推荐流最上方（原先埋在「订阅来源」里，用户找不到）。
  const interestsBlock = managerPage.locator('[data-discover-interests]');
  await interestsBlock.waitFor({ state: 'visible', timeout: 15_000 });
  const interestsBox = await interestsBlock.boundingBox();
  const summaryBox = await managerPage.locator('[data-discovery-summary]').first().boundingBox();
  assert.ok(interestsBox && summaryBox && interestsBox.y < summaryBox.y, '兴趣编辑应排在推荐列表上方');
  await interestsBlock.locator('[data-action="toggle-interest-editor"]').click();
  await interestsBlock.locator('input').fill('向量数据库');
  await interestsBlock.locator('[data-action="add-custom-interest"]').click();
  await managerPage.locator('[data-custom-interest]').filter({ hasText: '向量数据库' }).waitFor({ state: 'visible', timeout: 10_000 });
  console.log(`[E2E:${browserLabel}] ✓ Interest editor sits above the feed and accepts new topics`);

  await managerPage.goto(`${managerUrl}#/settings`);
  await managerPage.locator('[data-settings-section="discovery-preferences"]').waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(
    await managerPage.locator('[role="switch"][data-setting]').count(),
    0,
    '发现偏好不应提供推荐/自动发现/通知开关',
  );
  await managerPage.locator('[data-action="clear-recommendation-cache"]').waitFor({ state: 'visible', timeout: 10_000 });
  console.log(`[E2E:${browserLabel}] ✓ Discover preferences live in Settings and carry no feature switches`);

  await managerPage.goto(`${managerUrl}#/discover`);
  await managerPage.getByRole('tab', { name: /^关注/ }).click();
  await followInput.waitFor({ state: 'visible', timeout: 10_000 });

  // SSRF guard: private/loopback URLs must be rejected without creating a follow item.
  await followInput.fill(`http://127.0.0.1:${port}/feed.xml`);
  await managerPage.locator('[data-action="add-follow"]').click();
  await managerPage.getByText(/仅支持访问公网网页地址/).first().waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await managerPage.locator('[data-follow-item]').filter({ hasText: '127.0.0.1' }).count(), 0, '内网地址不应被添加为关注项');
  console.log(`[E2E:${browserLabel}] ✓ SSRF guard rejected loopback URL in follow input`);

  const watchUrl = `http://webmemory.test:${port}/watch-page`;
  await followInput.fill(watchUrl);
  await managerPage.locator('[data-action="add-follow"]').click();
  await managerPage.locator('[data-follow-item]').filter({ hasText: 'Watched Live Page' }).first().waitFor({ state: 'visible', timeout: 20_000 });
  await new Promise((resolve) => setTimeout(resolve, 500));

  await fetch(`http://127.0.0.1:${port}/__set-watch-version?v=2`);
  await managerPage.getByRole('button', { name: '立即检查 Watched Live Page' }).click();
  await managerPage.locator('[data-page-update-item]').getByText(/重大更新段落/).waitFor({ state: 'visible', timeout: 20_000 });
  console.log(`[E2E:${browserLabel}] ✓ Page tracking detected content diff and generated notification summary`);

  await managerPage.locator('[data-action="open-update-detail"]').first().click();
  const updateDialog = managerPage.getByRole('dialog', { name: '更新详情与对比' });
  await updateDialog.waitFor({ state: 'visible', timeout: 10_000 });
  await updateDialog.getByRole('heading', { name: '新增内容' }).waitFor({ state: 'visible', timeout: 15_000 });
  await updateDialog.getByRole('heading', { name: '新旧正文对比' }).waitFor({ state: 'visible', timeout: 10_000 });
  assert.ok((await updateDialog.innerText()).includes('重大更新段落'), '更新详情应展示新增段落与新旧正文对比');
  await updateDialog.getByRole('button', { name: '标为已读' }).click();
  await updateDialog.getByText('已读', { exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
  await updateDialog.getByRole('button', { name: '关闭更新详情' }).click();
  await updateDialog.waitFor({ state: 'hidden', timeout: 10_000 });
  console.log(`[E2E:${browserLabel}] ✓ Update detail modal showed before/after diff and marked update read`);

  await managerPage.getByRole('switch', { name: '暂停关注 Watched Live Page' }).click();
  await waitForCondition(
    async () => (await managerPage.getByRole('switch', { name: '恢复关注 Watched Live Page' }).getAttribute('aria-checked')) === 'false',
    '暂停关注页面',
  );
  await managerPage.getByRole('switch', { name: '恢复关注 Watched Live Page' }).click();
  await waitForCondition(
    async () => (await managerPage.getByRole('switch', { name: '暂停关注 Watched Live Page' }).getAttribute('aria-checked')) === 'true',
    '恢复关注页面',
  );
  await managerPage.getByRole('button', { name: '取消关注 Watched Live Page' }).click();
  await managerPage.locator('[data-tracked-page-row]').filter({ hasText: 'Watched Live Page' }).waitFor({ state: 'detached', timeout: 10_000 });
  console.log(`[E2E:${browserLabel}] ✓ Tracking pause/resume and cleanup verified`);

  // History single and batch deletion.
  const batch1 = `http://webmemory.test:${port}/batch-one`;
  const batch2 = `http://webmemory.test:${port}/batch-two`;
  await visitAndWaitClose(context, batch1);
  await visitAndWaitClose(context, batch2);
  await waitForCondition(async () => (await readHistoryRecords(managerPage)).length >= 4, '写入 batch 测试记录');

  await managerPage.goto(`${managerUrl}#/history`);
  await managerPage.locator('article').filter({ hasText: 'batch-one' }).first().waitFor({ state: 'visible', timeout: 15_000 });
  await managerPage.locator('article').filter({ hasText: 'batch-one' }).locator('input[type=checkbox]').check();
  await managerPage.locator('article').filter({ hasText: 'batch-two' }).locator('input[type=checkbox]').check();
  await managerPage.getByRole('button', { name: /批量删除/ }).click();
  await managerPage.getByRole('dialog').getByRole('button', { name: '批量删除', exact: true }).click();
  await waitForCondition(async () => {
    const items = await readHistoryRecords(managerPage);
    return !items.some((item) => item.url === batch1 || item.url === batch2);
  }, '批量删除从 IndexedDB 移除记录');

  await deleteHistoryByText(managerPage, 'beta-memory');
  await waitForCondition(async () => !(await readHistoryRecords(managerPage)).some((item) => item.url === betaUrl), '单条删除移除 beta');
  console.log('[E2E] ✓ History UI single delete and batch delete verified');

  // Settings no longer exposes recording toggles; recording stays on and exclusions still work.
  await managerPage.goto(`${managerUrl}#/settings`);
  await managerPage.getByLabel('排除域名').waitFor({ state: 'visible', timeout: 15_000 });
  assert.equal(await managerPage.getByRole('switch').count(), 0, '设置页不应提供记录开关');
  const alwaysRecordedUrl = `http://webmemory.test:${port}/always-recorded-page`;
  await visitAndWaitClose(context, alwaysRecordedUrl);
  await waitForCondition(
    async () => (await readHistoryRecords(managerPage)).some((item) => item.url === alwaysRecordedUrl),
    '自动记录无需开关保持开启',
  );

  await managerPage.getByLabel('排除域名').fill('excluded.test');
  await managerPage.getByRole('button', { name: '添加排除' }).click();
  await managerPage.getByText('excluded.test', { exact: true }).first().waitFor();
  await visitAndWaitClose(context, `http://excluded.test:${port}/excluded-page`);
  await managerPage.waitForTimeout(1300);
  assert.ok(!(await readHistoryRecords(managerPage)).some((item) => item.domain === 'excluded.test'), '排除域名不应被记录');
  await managerPage.getByRole('button', { name: '移除 excluded.test' }).click();
  console.log('[E2E] ✓ Settings has no recording toggles; automatic recording and domain exclusion verified');

  // Global TopBar search is the primary entry to full search results without a sidebar menu item.
  await managerPage.goto(`${managerUrl}#/dashboard`);
  await managerPage.locator('input[data-action="dashboard-search"]').waitFor({ state: 'visible', timeout: 10_000 });
  const globalSearch = managerPage.getByLabel('全局搜索');
  await globalSearch.fill('alpha-memory');
  await managerPage.getByRole('button', { name: '搜索', exact: true }).click();
  await managerPage.waitForURL(/#\/search\?q=alpha-memory/, { timeout: 10_000 });
  await managerPage.getByLabel('搜索关键词').waitFor({ state: 'visible', timeout: 10_000 });
  console.log('[E2E] ✓ TopBar global search button routes to full search results page');

  // MiniSearch UI query and highlight.
  await managerPage.goto(`${managerUrl}#/search`);
  const searchInput = managerPage.locator('main input[aria-label="搜索关键词"]');
  await searchInput.waitFor({ state: 'visible', timeout: 15_000 });
  await managerPage.waitForFunction(() => !document.body.innerText.includes('正在更新索引'), { timeout: 20_000 });
  try {
    await searchInput.fill('alpha-memory', { timeout: 15_000 });
    await searchInput.press('Enter');
    await managerPage.locator('mark').filter({ hasText: /Alpha|alpha/i }).first().waitFor({ state: 'visible', timeout: 10_000 });
  } catch (error) {
    const info = await managerPage.evaluate(() => ({ href: location.href, mainText: document.querySelector('main')?.innerText?.slice(0, 800), inputs: Array.from(document.querySelectorAll('input')).map((i) => i.getAttribute('aria-label')) })).catch((e) => ({ evalError: String(e) }));
    console.error('[SEARCH-DUMP]', JSON.stringify(info), 'pageErrors=', JSON.stringify(pageErrors));
    throw error;
  }
  console.log('[E2E] ✓ MiniSearch query and highlighted results verified');

  // Export JSON & ZIP through the standard File System Access picker interface (embedded in Settings).
  await managerPage.goto(`${managerUrl}#/backup`);
  await managerPage.waitForURL(/#\/settings/, { timeout: 10_000 });
  await managerPage.getByRole('button', { name: '导出 JSON', exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
  await managerPage.evaluate(() => {
    window.__savedBlobs = {};
    window.showSaveFilePicker = async (options) => {
      let blobToWrite = null;
      return {
        name: options.suggestedName,
        createWritable: async () => ({
          write: async (data) => { blobToWrite = data; },
          close: async () => {
            window.__savedBlobs[options.suggestedName] = blobToWrite;
          },
        }),
      };
    };
  });
  await managerPage.getByRole('button', { name: '导出 JSON', exact: true }).click();
  await managerPage.waitForFunction(() => Object.keys(window.__savedBlobs).some((name) => name.endsWith('.json')));
  const jsonExportInfo = await managerPage.evaluate(async () => {
    const name = Object.keys(window.__savedBlobs).find((key) => key.endsWith('.json'));
    const blob = window.__savedBlobs[name];
    const dataUrl = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    });
    return { name, base64: String(dataUrl).split(',')[1] };
  });
  assert.match(jsonExportInfo.name, /^WebMemory_backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.json$/);
  const jsonPath = path.join(downloadDir, jsonExportInfo.name);
  fs.writeFileSync(jsonPath, Buffer.from(jsonExportInfo.base64, 'base64'));
  const exportedJson = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  assert.equal(exportedJson.app, 'WebMemory');
  assert.equal(exportedJson.schemaVersion, 6);
  assert.ok(exportedJson.insights && Array.isArray(exportedJson.insights.topicMeta), 'JSON 导出应包含洞察元数据');
  assert.ok(exportedJson.records.some((item) => item.url === alphaUrl));
  assert.ok(Array.isArray(exportedJson.discover?.favorites) && exportedJson.discover.favorites.some((item) => item.title === 'Alpha Memory 本地检索深度解析'), 'JSON 导出应包含收藏数据');
  assert.ok(Array.isArray(exportedJson.discover?.feeds) && exportedJson.discover.feeds.some((item) => item.url.includes('/feed.xml')), 'JSON 导出应包含订阅源数据');
  assert.ok(Array.isArray(exportedJson.discover?.trackedPages), 'JSON 导出应包含关注页面数据');

  await managerPage.getByRole('button', { name: '导出 ZIP 完整备份' }).click();
  await managerPage.waitForFunction(() => Object.keys(window.__savedBlobs).some((name) => name.endsWith('.zip')));
  const zipExportInfo = await managerPage.evaluate(async () => {
    const name = Object.keys(window.__savedBlobs).find((key) => key.endsWith('.zip'));
    const blob = window.__savedBlobs[name];
    const dataUrl = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsDataURL(blob);
    });
    return { name, base64: String(dataUrl).split(',')[1] };
  });
  assert.match(zipExportInfo.name, /^WebMemory_backup_.*\.zip$/);
  const zipPath = path.join(downloadDir, zipExportInfo.name);
  fs.writeFileSync(zipPath, Buffer.from(zipExportInfo.base64, 'base64'));
  const zipReader = new ZipReader(new BlobReader(new Blob([fs.readFileSync(zipPath)])));
  const entries = await zipReader.getEntries();
  assert.deepEqual(entries.map((entry) => entry.filename).sort(), ['data.json', 'database-info.json', 'manifest.json']);
  const dbInfoEntry = entries.find((entry) => entry.filename === 'database-info.json');
  const dbInfo = JSON.parse(await dbInfoEntry.getData(new TextWriter()));
  assert.equal(dbInfo.schemaVersion, 6, 'ZIP database-info 应记录 Schema v6');
  assert.ok(dbInfo.tables.topics && dbInfo.tables.topicPages && dbInfo.tables.digests, 'ZIP database-info 应包含派生表统计');
  for (const table of ['feeds', 'recommendations', 'trackedPages', 'pageUpdates', 'favorites', 'pageSnapshots']) {
    assert.ok(dbInfo.tables[table], `ZIP database-info 应包含 ${table} 表统计`);
  }
  assert.ok(dbInfo.tables.favorites.count >= 1, 'ZIP database-info 应统计收藏数量');
  assert.ok(dbInfo.tables.feeds.count >= 1, 'ZIP database-info 应统计订阅源数量');
  await zipReader.close();
  console.log('[E2E] ✓ JSON and ZIP custom-location export with dated filenames verified');

  // Bad import rejected without DB damage; valid export restores deleted data.
  const badFile = path.join(downloadDir, 'unsupported.json');
  fs.writeFileSync(badFile, JSON.stringify({ app: 'WebMemory', formatVersion: 99, schemaVersion: 2, recordCount: 0, records: [] }));
  await managerPage.locator('input[type=file]').setInputFiles(badFile);
  await managerPage.getByText('预检未通过（原数据库未做任何修改）').waitFor({ state: 'visible', timeout: 10_000 });

  await deleteHistoryByText(managerPage, 'alpha-memory');
  assert.ok(!(await readHistoryRecords(managerPage)).some((item) => item.url === alphaUrl));

  await managerPage.goto(`${managerUrl}#/settings`);
  await managerPage.locator('input[type=file]').setInputFiles(jsonPath);
  await managerPage.getByText(`导入预检通过：${jsonExportInfo.name}`).waitFor({ state: 'visible', timeout: 15_000 });
  await managerPage.getByText('附带发现与关注数据：').waitFor({ state: 'visible', timeout: 10_000 });
  await managerPage.getByRole('button', { name: /确认合并导入/ }).click();
  await managerPage.getByText('合并导入完成', { exact: true }).waitFor({ state: 'visible', timeout: 20_000 });
  assert.ok((await readHistoryRecords(managerPage)).some((item) => item.url === alphaUrl), '合并导入应恢复被删除的 alpha 记录');
  console.log('[E2E] ✓ Invalid import safety and JSON merge recovery verified');

  // Stop service worker and verify MV3 restart capture.
  for (const worker of context.serviceWorkers()) {
    try {
      if ((await worker.evaluate(() => chrome.runtime?.getManifest?.().name)) === 'WebMemory') {
        await worker.evaluate(() => self.close()).catch(() => undefined);
      }
    } catch {
      // Ignore already closed workers.
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 800));
  const restartUrl = `http://webmemory.test:${port}/after-sw-restart`;
  await visitAndWaitClose(context, restartUrl);
  await waitForCondition(async () => (await readHistoryRecords(managerPage)).some((item) => item.url === restartUrl), 'Service Worker 重启后继续采集');
  console.log(`[E2E:${browserLabel}] ✓ PASS — Service worker restart capture verified. Artifacts in ${tempRoot}`);
  console.log(`[E2E:${browserLabel}] Page errors observed: ${pageErrors.length}`);
  assert.deepEqual(pageErrors, [], `管理页出现未捕获异常: ${pageErrors.join('; ')}`);
} finally {
  await context?.close().catch(() => undefined);
  await new Promise((resolve) => server.close(resolve));
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    console.warn(`[E2E] Temporary profile cleanup deferred: ${tempRoot}`);
  }
}
