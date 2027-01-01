import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const root = path.resolve(import.meta.dirname, '../..');
const extensionPath = path.join(root, '.output', 'chrome-mv3');
const assetsDir = path.join(root, 'video', 'assets');
fs.mkdirSync(assetsDir, { recursive: true });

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

function localDay(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const now = Date.now();
const HOUR = 3_600_000;
const DAY = 86_400_000;
const rawRecords = [];

function addRecord({ url, title, domain, hoursAgo, visitCount = 1, dwellMin = 0, activeDays = 1, firstDaysAgo = null, visitTimes = null }) {
  const lastVisitTime = now - hoursAgo * HOUR;
  const firstVisitTime = now - (firstDaysAgo ?? hoursAgo / 24) * DAY;
  rawRecords.push({
    url,
    title,
    domain,
    firstVisitTime,
    lastVisitTime,
    visitCount,
    totalDwellMs: dwellMin * 60_000,
    activeDays,
    lastDwellDay: localDay(lastVisitTime),
    createdAt: firstVisitTime,
    updatedAt: lastVisitTime,
  });
}

const topics = [
  {
    match: ['milvus', 'vector', 'qdrant'],
    meta: {
      title: '向量数据库选型与性能调优',
      goalNote: '对比 Milvus / Qdrant 在内存受限场景下的索引与召回表现',
      status: 'active',
    },
    pages: [
      ['https://milvus.io/docs/index-types', 'Milvus Vector Database Guide: Index Types and Memory Tuning', 'milvus.io', 5, 7, 28, 5, 22],
      ['https://qdrant.tech/documentation/indexing', 'Qdrant Vector Database Guide: Indexing and Search Optimization', 'qdrant.tech', 9, 5, 21, 4, 18],
      ['https://zilliz.com/learn/vector-database-benchmark', 'Milvus vs Qdrant Vector Database Guide: Benchmark Comparison', 'zilliz.com', 20, 4, 16, 3, 15],
      ['https://github.com/milvus-io/milvus', 'Milvus Vector Database Guide: Open Source GitHub Repository', 'github.com', 28, 6, 12, 4, 16],
      ['https://arxiv.org/abs/ann-benchmarks', 'Milvus Qdrant Vector Database Guide: Recall and Latency Benchmarks', 'arxiv.org', 33, 3, 14, 2, 10],
      ['https://zhuanlan.zhihu.com/p/vector-db-guide', 'Milvus Qdrant Vector Database Guide: Selection and Tuning', 'zhuanlan.zhihu.com', 50, 4, 9, 2, 8],
    ],
  },
  {
    match: ['mcp', 'agent', 'tool'],
    meta: {
      title: 'MCP 与 AI Agent 工具链',
      goalNote: '梳理工具调用协议，评估多步骤 Agent 工作流落地方式',
      status: 'active',
    },
    pages: [
      ['https://modelcontextprotocol.io/docs', 'MCP Agent Tool Guide: Model Context Protocol Documentation', 'modelcontextprotocol.io', 7, 6, 24, 5, 20],
      ['https://docs.anthropic.com/tool-use', 'MCP Agent Tool Guide: Claude Tool Use Development', 'docs.anthropic.com', 12, 5, 19, 4, 17],
      ['https://langchain-ai.github.io/langgraph', 'MCP Agent Tool Guide: LangGraph Multi-step Workflow', 'langchain-ai.github.io', 26, 4, 15, 3, 14],
      ['https://github.com/modelcontextprotocol/servers', 'MCP Agent Tool Guide: Connect Local Tools and Data Sources', 'github.com', 38, 5, 11, 3, 12],
      ['https://platform.openai.com/docs/function-calling', 'MCP Agent Tool Guide: Function Calling and Invocation', 'platform.openai.com', 55, 3, 10, 2, 9],
      ['https://docs.cursor.com/context', 'MCP Agent Tool Guide: Cursor Context Engineering', 'docs.cursor.com', 70, 4, 8, 2, 7],
    ],
  },
  {
    match: ['performance', 'vitals', 'vue'],
    meta: {
      title: '前端性能优化实战',
      goalNote: '聚焦 Core Web Vitals 与 Vue 3 渲染性能，整理可落地的性能检查单',
      status: 'paused',
    },
    pages: [
      ['https://web.dev/articles/vitals', 'Web Performance Optimization Guide: Core Web Vitals', 'web.dev', 15, 5, 18, 4, 19],
      ['https://vuejs.org/guide/best-practices/performance', 'Web Performance Optimization Guide: Vue 3 Best Practices', 'vuejs.org', 22, 4, 14, 3, 16],
      ['https://developer.chrome.com/docs/lighthouse', 'Web Performance Optimization Guide: Lighthouse Audit and Scoring', 'developer.chrome.com', 40, 3, 12, 2, 13],
      ['https://vitejs.dev/guide/why', 'Web Performance Optimization Guide: Vite ESM and Build Speed', 'vitejs.dev', 62, 4, 9, 2, 11],
      ['https://web.dev/articles/inp', 'Web Performance Optimization Guide: INP Interaction to Next Paint', 'web.dev', 80, 3, 7, 2, 6],
    ],
  },
  {
    match: ['product', 'launch', 'saas'],
    meta: {
      title: '独立产品发布与增长',
      goalNote: '准备 1.0 发布清单：渠道预热、订阅计费与冷启动反馈收集',
      status: 'active',
    },
    pages: [
      ['https://www.producthunt.com/launch-guide', 'Product Launch Guide: Product Hunt Front Page Strategy', 'producthunt.com', 18, 4, 13, 3, 14],
      ['https://www.indiehackers.com/launch-checklist', 'Product Launch Guide: Indie Hackers Checklist', 'indiehackers.com', 30, 3, 11, 2, 12],
      ['https://stripe.com/docs/billing', 'Product Launch Guide: Stripe Billing Subscription Setup', 'stripe.com', 44, 4, 10, 3, 15],
      ['https://posthog.com/docs', 'Product Launch Guide: PostHog Product Analytics', 'posthog.com', 66, 3, 8, 2, 9],
      ['https://www.reddit.com/r/SaaS/launch-feedback', 'Product Launch Guide: SaaS Cold Start Feedback', 'reddit.com', 90, 2, 6, 2, 8],
    ],
  },
  {
    match: ['design', 'system', 'figma'],
    meta: {
      title: '设计系统与信息层级',
      goalNote: '',
      status: 'active',
    },
    pages: [
      ['https://tailwindcss.com/docs', 'Design System Guide: Tailwind CSS UI Tokens', 'tailwindcss.com', 11, 5, 15, 4, 21],
      ['https://www.figma.com/blog/design-systems', 'Design System Guide: Figma UI Consistency', 'figma.com', 25, 3, 12, 2, 17],
      ['https://m3.material.io', 'Design System Guide: Material Design 3 UI Guidelines', 'm3.material.io', 48, 4, 9, 2, 13],
      ['https://www.nngroup.com/articles/visual-hierarchy', 'Design System Guide: Visual Hierarchy and UI Principles', 'nngroup.com', 75, 2, 8, 2, 8],
    ],
  },
];

for (const topic of topics) {
  for (const [url, title, domain, hoursAgo, visitCount, dwellMin, activeDays, firstDaysAgo] of topic.pages) {
    addRecord({ url, title, domain, hoursAgo, visitCount, dwellMin, activeDays, firstDaysAgo });
  }
}

// UTM / tracking variants: merged by canonical URL so the reduction metric looks realistic.
const variants = [
  ['https://milvus.io/docs/index-types?utm_source=newsletter&ref=weekly', 'Milvus Vector Database Guide: Index Types and Memory Tuning', 'milvus.io', 6],
  ['https://milvus.io/docs/index-types?utm_source=twitter', 'Milvus Vector Database Guide: Index Types and Memory Tuning', 'milvus.io', 4],
  ['https://qdrant.tech/documentation/indexing?utm_campaign=benchmark', 'Qdrant Vector Database Guide: Indexing and Search Optimization', 'qdrant.tech', 10],
  ['https://modelcontextprotocol.io/docs?ref=hn', 'MCP Agent Tool Guide: Model Context Protocol Documentation', 'modelcontextprotocol.io', 8],
  ['https://web.dev/articles/vitals?utm_source=devtools', 'Web Performance Optimization Guide: Core Web Vitals', 'web.dev', 17],
  ['https://tailwindcss.com/docs?utm_source=sidebar', 'Design System Guide: Tailwind CSS UI Tokens', 'tailwindcss.com', 12],
  ['https://www.producthunt.com/launch-guide?utm_medium=social', 'Product Launch Guide: Product Hunt Front Page Strategy', 'producthunt.com', 19],
  ['https://langchain-ai.github.io/langgraph?utm_source=docs', 'MCP Agent Tool Guide: LangGraph Multi-step Workflow', 'langchain-ai.github.io', 27],
];
for (const [url, title, domain, hoursAgo] of variants) {
  addRecord({ url, title, domain, hoursAgo, visitCount: 1, dwellMin: 4, activeDays: 1, firstDaysAgo: hoursAgo / 24 });
}

// Search queries (including repeated unresolved ones).
const searches = [
  ['Milvus Vector Database Memory Tuning', 3.2],
  ['Milvus Vector Database Memory Tuning', 4.1],
  ['Milvus Vector Database Memory Tuning', 5.4],
  ['MCP Agent Tool Calling Best Practices', 11],
  ['Vue 3 Web Performance Optimization', 20],
  ['Product Launch SaaS Checklist', 29],
];
for (const [index, [query, hoursAgo]] of searches.entries()) {
  const encoded = encodeURIComponent(query).replace(/%20/g, '+');
  addRecord({
    url: `https://www.google.com/search?q=${encoded}&hl=zh-CN&num=10&start=${index}`,
    title: `Google 搜索：${query}`,
    domain: 'www.google.com',
    hoursAgo,
    visitCount: 1,
    dwellMin: 2,
    activeDays: 1,
    firstDaysAgo: hoursAgo / 24,
  });
}

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'webmemory-promo-'));
const context = await chromium.launchPersistentContext(path.join(tempRoot, 'profile'), {
  executablePath: resolveChromium(),
  headless: true,
  viewport: { width: 1440, height: 960 },
  deviceScaleFactor: 2,
  args: [
    `--disable-extensions-except=${extensionPath}`,
    `--load-extension=${extensionPath}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    '--disable-background-networking',
    '--disable-features=msEdgeSidebarV2,msRewards',
  ],
});

try {
  let extensionId = '';
  const deadline = Date.now() + 25_000;
  while (!extensionId && Date.now() < deadline) {
    for (const worker of context.serviceWorkers()) {
      if (!worker.url().startsWith('chrome-extension://')) continue;
      try {
        if ((await worker.evaluate(() => chrome.runtime?.getManifest?.().name)) === 'WebMemory') {
          extensionId = new URL(worker.url()).host;
          break;
        }
      } catch {
        // ignore restarting worker
      }
    }
    if (!extensionId) await new Promise((r) => setTimeout(r, 300));
  }
  assert.ok(extensionId, 'extension service worker not found');
  const managerUrl = `chrome-extension://${extensionId}/manager.html`;
  const page = await context.newPage();
  page.on('pageerror', (err) => console.error('[pageerror]', err.message));
  await page.goto(`${managerUrl}#/dashboard`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: '今日记忆简报' }).waitFor({ state: 'visible' });
  await page.addStyleTag({ content: '::-webkit-scrollbar{display:none!important}' });

  await page.evaluate(async (records) => {
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('WebMemoryDB');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(['history', 'digests'], 'readwrite');
        const store = tx.objectStore('history');
        tx.objectStore('digests').clear();
        for (const record of records) {
          const req = store.put(record);
          req.onerror = () => reject(req.error ?? new Error(`put failed: ${record.url}`));
        }
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
      };
    });
  }, rawRecords);

  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: '今日线索复盘' }).waitFor({ state: 'visible', timeout: 20_000 });
  await page.locator('[data-topic-card]').first().waitFor({ state: 'visible', timeout: 30_000 });

  // Apply custom topic metadata directly to derived topics, then reload.
  const topicsBefore = await page.evaluate(async () => {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('WebMemoryDB');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('topics', 'readonly');
        const getAll = tx.objectStore('topics').getAll();
        getAll.onsuccess = () => { resolve(getAll.result); db.close(); };
        getAll.onerror = () => reject(getAll.error);
      };
    });
  });
  console.log('initial topics:', topicsBefore.map((t) => ({ id: t.id, key: t.key, title: t.title, keywords: t.keywords })));

  await page.evaluate(async (topicMetaRules) => {
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('WebMemoryDB');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('topics', 'readwrite');
        const store = tx.objectStore('topics');
        const getAll = store.getAll();
        getAll.onsuccess = () => {
          const remaining = [...getAll.result].sort((a, b) => (b.heatScore ?? 0) - (a.heatScore ?? 0));
          for (const rule of [...topicMetaRules].sort((a, b) => b.priority - a.priority)) {
            const index = remaining.findIndex((topic) => {
              const haystack = `${topic.title} ${topic.keywords.join(' ')}`.toLowerCase();
              return rule.match.some((word) => haystack.includes(word));
            });
            if (index < 0) continue;
            const [topic] = remaining.splice(index, 1);
            store.put({
              ...topic,
              title: rule.meta.title,
              isCustomTitle: true,
              goalNote: rule.meta.goalNote,
              status: rule.meta.status,
              updatedAt: Date.now(),
            });
          }
        };
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, topics.map((t, index) => ({ match: t.match, meta: t.meta, priority: topics.length - index })));

  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: '今日线索复盘' }).waitFor({ state: 'visible', timeout: 20_000 });
  await page.locator('[data-topic-card]').first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.waitForTimeout(800);

  const shot = async (name) => {
    await page.screenshot({ path: path.join(assetsDir, name), type: 'png' });
    console.log('saved', name);
  };

  // 1. Dashboard top.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await shot('dashboard-top.png');

  // 2. Dashboard topics cards.
  await page.locator('section[aria-label="研究主题"]').evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.evaluate(() => window.scrollBy(0, -92));
  await page.waitForTimeout(500);
  await shot('dashboard-topics.png');

  // 3. Topic detail modal.
  await page.locator('[data-topic-card]').filter({ hasText: '向量数据库选型与性能调优' }).first().getByRole('button', { name: /主题详情/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('heading', { name: '主题线索详情' }).waitFor({ state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(500);
  await shot('topic-detail.png');
  await dialog.getByRole('button', { name: '关闭主题详情' }).click();
  await dialog.waitFor({ state: 'hidden' });

  // 4. History topic aggregation.
  await page.goto(`${managerUrl}#/history`, { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: '按主题聚合' }).click();
  await page.locator('[data-topic-card]').first().waitFor({ state: 'visible', timeout: 20_000 });
  await page.waitForTimeout(500);
  await shot('history-topics.png');

  // 5. Search with highlight.
  await page.goto(`${managerUrl}#/search`, { waitUntil: 'networkidle' });
  const searchInput = page.getByLabel('搜索关键词');
  await searchInput.waitFor({ state: 'visible' });
  await page.waitForFunction(() => !document.body.innerText.includes('正在更新索引'), null, { timeout: 20_000 }).catch(() => undefined);
  await searchInput.fill('Milvus');
  await searchInput.press('Enter');
  await page.locator('mark').first().waitFor({ state: 'visible', timeout: 10_000 });
  await page.waitForTimeout(400);
  await shot('search.png');

  // 6. Settings.
  await page.goto(`${managerUrl}#/settings`, { waitUntil: 'networkidle' });
  await page.getByRole('switch', { name: '前台停留时长估算' }).waitFor({ state: 'visible' });
  await page.waitForTimeout(400);
  await shot('settings.png');

  // 7. Backup.
  await page.goto(`${managerUrl}#/backup`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: '导出 ZIP 完整备份' }).waitFor({ state: 'visible' });
  await page.waitForTimeout(400);
  await shot('backup.png');

  // Save metadata for animation copy.
  const summary = await page.evaluate(async () => {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('WebMemoryDB');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(['history', 'topics', 'digests'], 'readonly');
        const reqs = {
          history: tx.objectStore('history').getAll(),
          topics: tx.objectStore('topics').getAll(),
          digests: tx.objectStore('digests').getAll(),
        };
        tx.oncomplete = () => {
          db.close();
          resolve({ history: reqs.history.result, topics: reqs.topics.result, digests: reqs.digests.result });
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  });
  fs.writeFileSync(path.join(assetsDir, 'seed-summary.json'), JSON.stringify({
    recordCount: summary.history.length,
    topicCount: summary.topics.length,
    topics: summary.topics.map((t) => ({ title: t.title, keywords: t.keywords, status: t.status, dwell: t.totalDwellMs, pages: t.uniqueUrlCount, unresolved: t.unresolvedSearches })),
    digestSummary: summary.digests[0]?.summary ?? '',
  }, null, 2));
  console.log('capture done. topics:', summary.topics.map((t) => t.title).join(' | '));
} finally {
  await context.close().catch(() => undefined);
  try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch { /* ignore */ }
}
