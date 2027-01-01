import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { ZipReader, BlobReader, TextWriter, configure } from '@zip.js/zip.js';

configure({ useWebWorkers: false });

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
  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url || '/', 'http://localhost');
    const slug = parsed.pathname.replace(/^\//, '') || 'home';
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
    ignoreDefaultArgs: ['--disable-extensions'],
    viewport: { width: 1440, height: 960 },
    args: [
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-sync',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-features=msEdgeSidebarV2,msRewards',
      '--host-resolver-rules=MAP webmemory.test 127.0.0.1, MAP excluded.test 127.0.0.1',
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
  await managerPage.getByRole('heading', { name: '今日记忆简报' }).waitFor({ state: 'visible' });
  assert.equal(await managerPage.locator('nav a').count(), 5, '左侧导航应有 5 个页面入口');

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
  const dwellUrl = `http://webmemory.test:${port}/dwell-focus`;
  const dwellPage = await context.newPage();
  await dwellPage.goto(dwellUrl, { waitUntil: 'load' });
  await dwellPage.bringToFront();
  await dwellPage.waitForTimeout(3200);
  const switchPage = await context.newPage();
  await switchPage.goto(`http://webmemory.test:${port}/dwell-switch`, { waitUntil: 'load' });
  await switchPage.bringToFront();
  await switchPage.waitForTimeout(400);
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
  await managerPage.getByRole('heading', { name: '今日线索复盘' }).waitFor({ state: 'visible', timeout: 15_000 });
  await managerPage.locator('[data-topic-card]').first().waitFor({ state: 'visible', timeout: 20_000 });
  assert.ok((await managerPage.locator('[data-topic-card]').count()) >= 1, '仪表盘应展示至少一个主题卡片');
  assert.ok((await managerPage.locator('[data-insight-type]').count()) >= 1, '仪表盘应展示至少一张推荐卡片');
  await managerPage.locator('[data-topic-card]').first().getByRole('button', { name: /主题详情/ }).click();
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
  console.log('[E2E] ✓ History topic aggregation view verified');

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

  // Pause recording and excluded domains through real settings UI.
  await managerPage.goto(`${managerUrl}#/settings`);
  const toggle = managerPage.getByRole('switch', { name: '自动浏览记录' });
  await toggle.waitFor({ state: 'visible' });
  if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
  await waitForCondition(async () => (await toggle.getAttribute('aria-checked')) === 'true', '自动记录处于开启状态');
  await toggle.click();
  await waitForCondition(async () => (await toggle.getAttribute('aria-checked')) === 'false', '自动记录已暂停');

  const pausedUrl = `http://webmemory.test:${port}/paused-page`;
  await visitAndWaitClose(context, pausedUrl);
  await managerPage.waitForTimeout(1300);
  assert.ok(!(await readHistoryRecords(managerPage)).some((item) => item.url === pausedUrl), '暂停后不应写入新记录');

  await toggle.click();
  await waitForCondition(async () => (await toggle.getAttribute('aria-checked')) === 'true', '恢复自动记录');

  const attentionToggle = managerPage.getByRole('switch', { name: '前台停留时长估算' });
  await attentionToggle.waitFor({ state: 'visible' });
  await waitForCondition(async () => (await attentionToggle.getAttribute('aria-checked')) === 'true', '停留时长估算默认开启');
  await attentionToggle.click();
  await waitForCondition(async () => (await attentionToggle.getAttribute('aria-checked')) === 'false', '停留时长估算已关闭');
  await attentionToggle.click();
  await waitForCondition(async () => (await attentionToggle.getAttribute('aria-checked')) === 'true', '恢复停留时长估算');
  console.log('[E2E] ✓ Attention tracking toggle verified');

  await managerPage.getByLabel('排除域名').fill('excluded.test');
  await managerPage.getByRole('button', { name: '添加排除' }).click();
  await managerPage.getByText('excluded.test', { exact: true }).first().waitFor();
  await visitAndWaitClose(context, `http://excluded.test:${port}/excluded-page`);
  await managerPage.waitForTimeout(1300);
  assert.ok(!(await readHistoryRecords(managerPage)).some((item) => item.domain === 'excluded.test'), '排除域名不应被记录');
  await managerPage.getByRole('button', { name: '移除 excluded.test' }).click();
  console.log('[E2E] ✓ Pause recording and domain exclusion verified');

  // MiniSearch UI query and highlight.
  await managerPage.goto(`${managerUrl}#/search`);
  const searchInput = managerPage.getByLabel('搜索关键词');
  await searchInput.waitFor({ state: 'visible' });
  await managerPage.getByRole('button', { name: '已索引 0 条' }).waitFor({ state: 'visible', timeout: 15_000 }).catch(() => undefined);
  await managerPage.waitForFunction(() => !document.body.innerText.includes('正在更新索引'));
  await searchInput.fill('alpha-memory');
  await searchInput.press('Enter');
  await managerPage.locator('mark').filter({ hasText: /Alpha|alpha/i }).first().waitFor({ state: 'visible', timeout: 10_000 });
  console.log('[E2E] ✓ MiniSearch query and highlighted results verified');

  // Export JSON & ZIP through the standard File System Access picker interface.
  await managerPage.goto(`${managerUrl}#/backup`);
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
  assert.equal(exportedJson.schemaVersion, 3);
  assert.ok(exportedJson.insights && Array.isArray(exportedJson.insights.topicMeta), 'JSON 导出应包含洞察元数据');
  assert.ok(exportedJson.records.some((item) => item.url === alphaUrl));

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
  assert.ok(dbInfo.tables.topics && dbInfo.tables.topicPages && dbInfo.tables.digests, 'ZIP database-info 应包含派生表统计');
  await zipReader.close();
  console.log('[E2E] ✓ JSON and ZIP custom-location export with dated filenames verified');

  // Bad import rejected without DB damage; valid export restores deleted data.
  const badFile = path.join(downloadDir, 'unsupported.json');
  fs.writeFileSync(badFile, JSON.stringify({ app: 'WebMemory', formatVersion: 99, schemaVersion: 2, recordCount: 0, records: [] }));
  await managerPage.locator('input[type=file]').setInputFiles(badFile);
  await managerPage.getByText('预检未通过（原数据库未做任何修改）').waitFor({ state: 'visible', timeout: 10_000 });

  await deleteHistoryByText(managerPage, 'alpha-memory');
  assert.ok(!(await readHistoryRecords(managerPage)).some((item) => item.url === alphaUrl));

  await managerPage.goto(`${managerUrl}#/backup`);
  await managerPage.locator('input[type=file]').setInputFiles(jsonPath);
  await managerPage.getByText(`导入预检通过：${jsonExportInfo.name}`).waitFor({ state: 'visible', timeout: 15_000 });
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
