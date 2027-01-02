// 重截 README / 商店用的整页截图（01~07），从当前构建产物抓取。
//
// 用法：
//   node scripts/capture-store-screenshots.mjs            # 只出 store/screenshots 1280x800
//   node scripts/capture-store-screenshots.mjs --docs     # 另外刷新 docs/screenshots 的多宽度图
//
// 说明：
// 1. 截图里需要「有据可查」的历史数据，否则首页/主题/搜索都是空态。这里的做法是
//    在一个临时 profile 的 IndexedDB 里写入一份示例历史（真实站点 + 合理停留时长），
//    再让扩展自己跑主题聚类、价值评分与意图推荐——截图里的分析和数字都是产品算出来的，
//    不是画上去的。数据只存在于临时 profile，正式包与源码不受影响。
// 2. 可选站点权限在临时副本里提为安装即授予，避免自动化点不动「授权并开启」弹窗；
//    仓库源码与 release 包的权限声明保持原样。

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

const HOUR = 3600_000;
const DAY = 86_400_000;
const now = Date.now();

// [url, title, 累计停留分钟, 访问次数, 几小时前最后一次访问, 首次访问几天前]
// 标题刻意围绕 6 条真实主线写，让扩展自己聚出「浮力 · 压强」这种自然主题名，
// 而不是一堆单页碎主题。搜索页用真实搜索引擎 URL，触发意图推荐分支。
const SEED = [
  // 初中物理：浮力与压强（近期主线）
  ['https://www.pep.com.cn/czwl/jszx/tbjx/dzkb/201312/t20131209_1271315.htm', '浮力与压强 八年级 电子课本：人教版第十章', 26, 4, 2, 5],
  ['https://www.zxxk.com/soft/39281652.html', '浮力 八年级 教学设计：阿基米德原理实验探究', 19, 3, 5, 4],
  ['https://www.jyeoo.com/physics/ques/detail/2f3a1c7e', '浮力与压强 八年级 计算：称重法与压力差法', 14, 2, 27, 4],
  ['https://basic.smartedu.cn/tchMaterial/detail?contentId=66f1c0d2', '浮力与压强 八年级 单元复习课（智慧教育平台）', 11, 2, 30, 3],
  ['https://www.bilibili.com/video/BV1Gh4y1p7Zq', '浮力 八年级 实验演示：排开液体的体积', 22, 1, 8, 2],
  ['https://www.zhihu.com/question/48672123', '浮力与压强 八年级 难点：学生总把两者混起来', 9, 2, 26, 3],
  ['https://max.book118.com/html/2024/0315/8123045002006041.shtm', '浮力与压强 八年级 测试卷（含答案）', 12, 1, 50, 2],
  ['https://www.baidu.com/s?wd=浮力教学设计', '百度搜索：浮力 八年级 教学设计', 6, 3, 3, 4],

  // 检索增强生成（RAG）
  ['https://arxiv.org/abs/2402.19473', '检索增强生成 RAG：方法、评估与开放问题（综述）', 18, 2, 9, 6],
  ['https://arxiv.org/abs/2005.11401', '检索增强生成 RAG：面向知识密集任务的生成模型', 16, 1, 41, 4],
  ['https://huggingface.co/blog/mteb', '检索增强 RAG 评测：MTEB 排行榜怎么读', 7, 1, 33, 5],
  ['https://docs.llamaindex.ai/en/stable/understanding/agent/', '检索增强 RAG 分块策略：段落切分与召回取舍', 8, 1, 47, 4],
  ['https://www.anthropic.com/engineering/contextual-retrieval', '检索增强 RAG 上下文补全：工程实践与效果对比', 15, 2, 28, 5],
  ['https://www.bing.com/search?q=检索增强+分块策略', 'Bing 搜索：检索增强 RAG 分块策略', 4, 2, 51, 5],

  // 前端：Vue 响应式
  ['https://cn.vuejs.org/guide/essentials/reactivity-fundamentals.html', '响应式 Vue 3 基础：ref 与 reactive 的区别', 12, 3, 6, 7],
  ['https://cn.vuejs.org/guide/best-practices/performance.html', '响应式 Vue 3 性能：避免无谓的深度监听', 10, 1, 49, 3],
  ['https://juejin.cn/post/7354321987654321000', '响应式 Vue 3 + Dexie：做一个本地优先的小应用', 12, 1, 42, 3],
  ['https://cn.vuejs.org/guide/extras/reactivity-in-depth.html', '响应式 Vue 3 原理：依赖收集与触发更新', 8, 2, 44, 4],

  // 浏览器扩展：权限与 Manifest
  ['https://developer.chrome.com/docs/extensions/reference/api/history', '扩展权限：chrome.history 读取浏览历史', 11, 3, 12, 7],
  ['https://developer.chrome.com/docs/extensions/reference/api/favicon', '扩展权限：chrome.favicon 读取站点图标', 7, 1, 52, 3],
  ['https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle', '扩展 权限申请时机：Service Worker 生命周期', 14, 2, 31, 6],
  ['https://learn.microsoft.com/zh-cn/microsoft-edge/extensions/developer-guide/', '扩展 权限声明与审核：Edge 开发指南', 9, 2, 29, 5],
  ['https://wxt.dev/guide/essentials/entrypoints.html', '扩展 权限与 manifest：WXT 构建配置', 8, 1, 48, 4],

  // 县域教育与生源
  ['https://www.moe.gov.cn/jyb_sjzl/sjzl_fztjgb/202507/t20250716_1192345.html', '县域 生源：2025 年全国教育事业发展统计公报', 17, 3, 4, 6],
  ['https://www.gov.cn/zhengce/content/2024-09/26/content_6970000.htm', '县域 生源变化与普高发展：政策意见', 12, 2, 20, 5],
  ['https://www.thepaper.cn/newsDetail_forward_26123456', '县域 生源流失：一所初中三年少了两个班', 10, 2, 23, 4],
  ['https://www.zhihu.com/question/612345678', '县域 生源与教师编制：还值得考吗', 15, 2, 46, 5],

  // 向量检索与索引
  ['https://github.com/pgvector/pgvector', '向量检索：pgvector 的索引类型与查询算子', 13, 2, 34, 6],
  ['https://milvus.io/docs/overview.md', '向量检索：Milvus 架构概览与索引选型', 9, 1, 36, 5],
  ['https://www.pinecone.io/learn/series/faiss/hnsw/', '向量检索：HNSW 为什么快，代价在哪', 11, 2, 37, 5],

  // 本地存储
  ['https://developer.mozilla.org/zh-CN/docs/Web/API/IndexedDB_API/Using_IndexedDB', 'IndexedDB 事务：一次读写怎么保证原子', 16, 2, 25, 6],
  ['https://dexie.org/docs/Tutorial/Understanding-Dexie-database', 'IndexedDB 索引：复合索引与游标遍历（Dexie）', 9, 1, 45, 4],
  ['https://developer.mozilla.org/zh-CN/docs/Web/API/IDBVersionChangeEvent', 'IndexedDB 版本升级：从 v1 到 v6 的迁移', 7, 1, 55, 3],
];

function buildRecords() {
  const dayKey = (ts) => {
    const d = new Date(ts);
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${m}-${day}`;
  };
  return SEED.map(([url, title, minutes, visitCount, hoursAgo, firstDaysAgo]) => {
    const lastVisitTime = now - hoursAgo * HOUR;
    const firstVisitTime = Math.min(lastVisitTime, now - firstDaysAgo * DAY);
    const totalDwellMs = Math.round(minutes * 60_000);
    const dailyDwellMs = {};
    // 把停留时长摊到最近几天，今天与最近访问日占大头，让「今日估算停留」有数。
    const today = dayKey(now);
    const lastDay = dayKey(lastVisitTime);
    dailyDwellMs[today] = Math.round(totalDwellMs * 0.55);
    dailyDwellMs[lastDay] = (dailyDwellMs[lastDay] || 0) + Math.round(totalDwellMs * 0.25);
    dailyDwellMs[dayKey(now - 2 * DAY)] = Math.round(totalDwellMs * 0.2);
    return {
      url,
      title,
      domain: new URL(url).hostname,
      firstVisitTime,
      lastVisitTime,
      visitCount,
      totalDwellMs,
      dailyDwellMs,
      activeDays: Math.min(visitCount, 3),
      lastDwellDay: today,
      createdAt: firstVisitTime,
      updatedAt: lastVisitTime,
    };
  });
}

async function main() {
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
  fs.mkdirSync(outDir, { recursive: true });

  const context = await chromium.launchPersistentContext(profile, {
    executablePath: resolveExecutable(),
    headless: true,
    locale: 'zh-CN',
    viewport: { width: 1280, height: 800 },
    args: [
      `--disable-extensions-except=${stage}`,
      `--load-extension=${stage}`,
      '--lang=zh-CN',
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });

  let worker = context.serviceWorkers().find((w) => w.url().includes('background.js'));
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 40_000 });
  const extensionId = new URL(worker.url()).host;
  console.log('extension id:', extensionId);

  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  const base = `chrome-extension://${extensionId}/manager.html`;
  await page.goto(`${base}#/dashboard`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(5000);

  // 写入示例历史并清掉旧聚类缓存，逼扩展重算
  const records = buildRecords();
  await page.evaluate(async (rows) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('WebMemoryDB');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const existing = Array.from(db.objectStoreNames);
    const extra = ['topics', 'topicPages', 'digests'].filter((name) => existing.includes(name));
    const tx = db.transaction(['history', ...extra], 'readwrite');
    tx.objectStore('history').clear();
    for (const name of extra) tx.objectStore(name).clear();
    for (const row of rows) tx.objectStore('history').put(row);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, records);
  console.log('seeded history rows:', records.length);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(9000);
  const only = (process.env.WM_ONLY || '').trim();
  if (only !== 'discover') {
  await page.screenshot({ path: path.join(outDir, '01-dashboard.png') });
  console.log('saved 01-dashboard');

  // 主题线索
  await page.goto(`${base}#/history?mode=topic`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-topic-card]', { timeout: 30_000 }).catch(() => {});
  await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(outDir, '02-topics.png') });
  console.log('saved 02-topics, cards=', await page.locator('[data-topic-card]').count());

  // 主题详情（点开第一张主题卡）
  const firstTopic = page.locator('[data-topic-card] button').first();
  if (await firstTopic.count()) {
    await firstTopic.click();
    await page.waitForTimeout(2200);
    await page.screenshot({ path: path.join(outDir, '03-topic-detail.png') });
    console.log('saved 03-topic-detail');
    await page.keyboard.press('Escape').catch(() => {});
    const closeBtn = page.locator('[role="dialog"] button').first();
    if (await closeBtn.count()) await closeBtn.click().catch(() => {});
    await page.waitForTimeout(800);
  }

  // 全文搜索
  await page.goto(`${base}#/search?q=${encodeURIComponent('浮力')}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  await page.screenshot({ path: path.join(outDir, '04-search.png') });
  console.log('saved 04-search');

  // 历史流水
  await page.goto(`${base}#/history`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4000);
  await page.screenshot({ path: path.join(outDir, '05-history.png') });
  console.log('saved 05-history');

  // 备份与恢复（设置页，滚到该分节而不露出虚线投放框）
  await page.goto(`${base}#/settings`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4000);
  await page.evaluate(() => {
    const heading = Array.from(document.querySelectorAll('h1, h2, h3, div, span'))
      .find((el) => el.textContent && el.textContent.trim() === '备份与恢复');
    if (heading) heading.scrollIntoView({ block: 'start' });
    window.scrollBy(0, -70);
  });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(outDir, '06-backup.png') });
  console.log('saved 06-backup');
  }

  // 为你发现
  await page.goto(`${base}#/discover`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-recommendation-card]', { timeout: 150_000 }).catch(() => {});
  const kws = (process.env.WM_SHOT_KEYWORDS || '大模型,初中物理教学,浏览器扩展,Vue')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const keyword of kws) {
    const input = page.getByPlaceholder(/例如/).first();
    await input.fill(keyword).catch(() => {});
    await input.press('Enter').catch(() => {});
    await page.waitForTimeout(1200);
  }
  // 只保留 AI/开发这一族的条目，避免首屏展示随机时政、娱乐热榜
  const aiChip = page.getByRole('button', { name: /AI 与人工智能/ }).first();
  if (await aiChip.count()) {
    await aiChip.click().catch(() => {});
    await page.waitForTimeout(4000);
  }
  // 等普通推荐卡（带推荐理由）真正出现，别只抓到热榜卡
  for (let i = 0; i < 60; i += 1) {
    const normal = await page.locator('[data-recommendation-card]:not(:has-text("热榜"))').count();
    const total = await page.locator('[data-recommendation-card]').count();
    if (normal >= 3 && total >= 5) {
      console.log(`cards total=${total} normal=${normal}`);
      break;
    }
    await page.waitForTimeout(3000);
  }
  await page.waitForTimeout(2500);
  // 首屏焦点卡常是随机热榜条目，取景避开它：滚到第一张普通推荐卡
  await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('[data-recommendation-card]'));
    const firstNormal = cards.find((el) => !el.textContent.includes('热榜'));
    if (firstNormal) {
      firstNormal.scrollIntoView({ block: 'start' });
      window.scrollBy(0, -132);
    }
  });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(outDir, '07-discover.png') });
  console.log(
    'saved 07-discover, normal=',
    await page.locator('[data-recommendation-card]:not(:has-text("热榜"))').count(),
  );

  if (process.argv.includes('--docs')) {
    const sizes = [
      { width: 1280, height: 800 },
      { width: 1440, height: 960 },
      { width: 1920, height: 1080 },
    ];
    const docsDir = path.resolve('docs/screenshots');
    fs.mkdirSync(docsDir, { recursive: true });
    const shots = [
      { route: '#/dashboard', name: 'dashboard' },
      { route: '#/history?mode=topic', name: 'history-topics' },
      { route: '#/history', name: 'history' },
      { route: `#/search?q=${encodeURIComponent('浮力')}`, name: 'search' },
      { route: '#/settings', name: 'settings' },
      { route: '#/discover', name: 'discover' },
    ];
    for (const shot of shots) {
      await page.goto(`${base}${shot.route}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(4000);
      for (const size of sizes) {
        await page.setViewportSize(size);
        await page.waitForTimeout(1300);
        await page.screenshot({ path: path.join(docsDir, `${shot.name}-${size.width}.png`) });
      }
      console.log('saved docs', shot.name);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
  }

  console.log('console errors:', errors.slice(0, 6));
  await context.close();
}

await main();
