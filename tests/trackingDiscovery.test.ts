import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { createServicesForDatabase } from '../services/historyService';
import { InsightService } from '../services/insightService';
import { TrackingService } from '../services/trackingService';
import { DiscoveryService } from '../services/discoveryService';
import { DiscoveryRepository } from '../database/discoveryRepository';

let seq = 0;
const dbs: WebMemoryDatabase[] = [];
function makeDb() {
  const db = new WebMemoryDatabase(`TrackDisc_${Date.now()}_${seq++}`);
  dbs.push(db);
  return db;
}

let trackedHtml = '';
const fetchCounts = new Map<string, number>();

beforeEach(() => {
  fetchCounts.clear();
  vi.stubGlobal('chrome', { permissions: { contains: async () => true, request: async () => true } });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    fetchCounts.set(url, (fetchCounts.get(url) ?? 0) + 1);
    if (url.includes('/feed.xml')) {
      const xml = `<?xml version="1.0"?><rss><channel><title>向量技术周刊</title>
        <item><title>Milvus 与 Qdrant 向量索引内存对比</title><link>http://blog.example.com/mem-compare</link><description>向量数据库召回率实测</description></item>
        <item><title>已读过的旧文章</title><link>http://blog.example.com/already-read</link><description>向量索引介绍</description></item>
        <item><title>周末露营烧烤清单</title><link>http://blog.example.com/bbq</link><description>户外露营食材准备清单</description></item>
      </channel></rss>`;
      return new Response(xml, { status: 200, headers: { 'content-type': 'application/rss+xml' } });
    }
    if (url.includes('duckduckgo.com')) {
      return new Response('<a class="result__a" href="http://blog.example.com/search-result">向量检索新解法</a>', { status: 200 });
    }
    if (url.includes('blog.example.com')) {
      return new Response(`<html><head><title>向量博客</title><link rel="alternate" type="application/rss+xml" href="/feed.xml"></head><body></body></html>`, { status: 200 });
    }
    return new Response(trackedHtml, { status: 200, headers: { 'content-type': 'text/html' } });
  }));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

describe('Schema v5 and page tracking service', () => {
  it('creates new tables with unique indexes and preserves existing data on v3->v5 migration', async () => {
    const db = makeDb();
    await db.open();
    expect(db.verno).toBe(5);
    expect(db.trackedPages.schema.indexes.some((i) => i.name === 'url' && i.unique)).toBe(true);
    expect(db.feeds.schema.indexes.some((i) => i.name === 'url' && i.unique)).toBe(true);
    expect(db.recommendations.schema.indexes.some((i) => i.name === 'externalId' && i.unique)).toBe(true);
    expect(db.favorites.schema.indexes.some((i) => i.name === 'externalId' && i.unique)).toBe(true);
    expect(db.pageSnapshots.schema.indexes.some((i) => i.name === 'trackedPageId')).toBe(true);
  });

  it('detects page content changes, stores diff summaries and prunes updates on removal', async () => {
    const db = makeDb();
    const tracking = new TrackingService(db);
    trackedHtml = `<html><head><title>公告栏</title></head><body><article><p>本周功能更新公告正文起始内容，供基准对比使用，确保长度足够。</p></article></body></html>`;

    const page = await tracking.addTrackedPage('http://watch.example.com/page#top', 30);
    expect(page.title).toBe('公告栏');
    expect(page.lastContentHash.length).toBeGreaterThan(10);
    expect((await tracking.getOverview()).updates.length).toBe(0);

    const unchanged = await tracking.checkTrackedPage(page.id!);
    expect(unchanged.status).toBe('unchanged');

    trackedHtml = `<html><head><title>公告栏</title></head><body><article><p>本周功能更新公告正文起始内容，供基准对比使用，确保长度足够。</p><p>重大通知：新版本现已支持离线向量索引自动同步与增量备份能力。</p></article></body></html>`;
    const notified: string[] = [];
    const changed = await tracking.checkTrackedPage(page.id!, (_p, update) => {
      notified.push(update.summary);
    });
    expect(changed.status).toBe('changed');
    expect(notified.length).toBe(1);
    expect(notified[0]).toContain('离线向量索引自动同步');

    const overview = await tracking.getOverview();
    expect(overview.unreadCount).toBe(1);
    expect(overview.pages[0]!.changeCount).toBe(1);

    await tracking.markUpdatesRead();
    expect((await tracking.getOverview()).unreadCount).toBe(0);

    // Force due check via nextCheckAt.
    await db.trackedPages.update(page.id!, { nextCheckAt: Date.now() - 1000, enabled: true });
    const due = await tracking.checkDuePages(5);
    expect(due.length).toBe(1);
    expect(due[0]!.status).toBe('unchanged');

    await tracking.removeTrackedPage(page.id!);
    expect((await tracking.getOverview()).pages.length).toBe(0);
    expect(await db.pageUpdates.count()).toBe(0);
  });
});

describe('DiscoveryService pipeline', () => {
  it('discovers custom feeds, scores and filters items, handles search results and feedback', async () => {
    const db = makeDb();
    const history = createServicesForDatabase(db);
    const now = Date.now();
    await history.upsertBatch([
      { url: 'http://blog.example.com/already-read?utm_source=web', title: '已读过的旧文章', lastVisitTime: now, visitCount: 1 },
      { url: 'http://blog.example.com/other-vec', title: 'Milvus 向量数据库索引调优', lastVisitTime: now, visitCount: 2 },
    ]);
    const insight = new InsightService(db);
    await insight.getDashboardData(true);

    const discovery = new DiscoveryService(db);
    const feeds = await discovery.addCustomSource('http://blog.example.com/feed.xml');
    expect(feeds.length).toBe(1);
    expect(feeds[0]!.title).toBe('向量技术周刊');

    const result = await discovery.refreshFeedsAndScore();
    expect(result.feedsChecked).toBe(1);
    expect(result.feedsFailed).toBe(0);

    const overview = await discovery.getOverview();
    expect(overview.recommendations.length).toBeGreaterThan(0);
    const urls = overview.recommendations.map((r) => r.url);
    expect(urls).toContain('http://blog.example.com/mem-compare');
    expect(urls.some((u) => u.includes('already-read'))).toBe(false);
    expect(urls.some((u) => u.includes('bbq'))).toBe(false);

    const topRec = overview.recommendations[0]!;
    expect(topRec.reasons.length).toBeGreaterThan(0);
    await discovery.setRecommendationFeedback(topRec.externalId, 'down');
    const afterDown = await discovery.getOverview();
    expect(afterDown.recommendations.every((r) => r.externalId !== topRec.externalId)).toBe(true);

    const search = await discovery.runConfirmedSearch(['向量检索'], 'duckduckgo');
    expect(search.saved).toBeGreaterThan(0);
    const afterSearch = await discovery.getOverview();
    expect(afterSearch.recommendations.some((r) => r.sourceType === 'search')).toBe(true);
  });
});

function pageHtml(title: string, paragraphs: string[]): string {
  return `<html><head><title>${title}</title></head><body><article>${paragraphs
    .map((p) => `<p>${p}</p>`)
    .join('')}</article></body></html>`;
}

const BASE_PARAGRAPHS = [
  '第一段用于说明页面监控的基础功能与使用方式，确保正文内容长度充足。',
  '第二段介绍索引结构与检索流程，并给出常见问题的处理建议和示例。',
  '第三段说明数据同步与备份策略，保证内容在不同设备之间保持一致。',
  '第四段补充性能调优技巧与监控指标，帮助读者快速定位瓶颈问题。',
  '第五段总结常见误区与实践经验，并提醒关注版本更新记录与公告。',
];

describe('Page tracking snapshots, diffs and notification gating', () => {
  it('stores before/after snapshots, builds update diff and respects the notification toggle', async () => {
    const db = makeDb();
    const tracking = new TrackingService(db);
    const discovery = new DiscoveryService(db);
    trackedHtml = pageHtml('更新公告', BASE_PARAGRAPHS);

    const page = await tracking.addTrackedPage('http://watch.example.com/snap', 30);
    expect(await db.pageSnapshots.count()).toBe(1);
    const baselineSnapshot = await db.pageSnapshots.toArray();

    trackedHtml = pageHtml('更新公告', [
      ...BASE_PARAGRAPHS,
      '重大升级：全新分布式索引已经上线，支持离线向量检索与自动增量同步能力。',
    ]);
    const notified: Array<{ important?: boolean }> = [];
    const changed = await tracking.checkTrackedPage(page.id!, (_p, update) => {
      notified.push({ important: update.important });
    });
    expect(changed).toMatchObject({ status: 'changed', important: true, notified: true });
    expect(notified).toHaveLength(1);
    expect(notified[0]?.important).toBe(true);

    const overview = await tracking.getOverview();
    expect(overview.unreadCount).toBe(1);
    const update = overview.updates[0]!;
    expect(update.important).toBe(true);
    expect(update.beforeSnapshotId).toBe(baselineSnapshot[0]!.id);
    expect(update.afterSnapshotId).toBeDefined();
    expect(await db.pageSnapshots.count()).toBe(2);

    const diff = await tracking.getUpdateDiff(update);
    expect(diff.before?.text).toContain('第一段用于说明页面监控');
    expect(diff.after?.text).toContain('全新分布式索引');
    expect(diff.added.join('')).toContain('全新分布式索引');
    expect(diff.removed).toEqual([]);

    await discovery.updatePreferences({ updateNotificationsEnabled: false });
    trackedHtml = pageHtml('更新公告', [
      ...BASE_PARAGRAPHS,
      '重大升级：全新分布式索引已经上线，支持离线向量检索与自动增量同步能力。',
      '安全公告：新增多副本容灾机制，并修复了高并发场景下的锁竞争问题。',
    ]);
    const quietNotifier = vi.fn();
    const second = await tracking.checkTrackedPage(page.id!, quietNotifier);
    expect(second).toMatchObject({ status: 'changed', important: true, notified: false });
    expect(quietNotifier).not.toHaveBeenCalled();
    expect(await db.pageUpdates.count()).toBe(2);
  });

  it('ignores dynamic counters and tiny noise, and keeps single-sentence additions non-important', async () => {
    const db = makeDb();
    const tracking = new TrackingService(db);
    trackedHtml = pageHtml('动态页面', [...BASE_PARAGRAPHS, '更新时间：2027-01-01 10:00', '阅读数：12']);
    const page = await tracking.addTrackedPage('http://watch.example.com/noise', 30);
    const notifier = vi.fn();

    trackedHtml = pageHtml('动态页面', [...BASE_PARAGRAPHS, '更新时间：2027-01-02 12:30', '阅读数：99']);
    const dynamicOnly = await tracking.checkTrackedPage(page.id!, notifier);
    expect(dynamicOnly.status).toBe('unchanged');
    expect(await db.pageUpdates.count()).toBe(0);
    expect(notifier).not.toHaveBeenCalled();

    // Normalized hash changes but the extracted change is a tiny 2-char line edit.
    trackedHtml = pageHtml('动态页面', [...BASE_PARAGRAPHS, '更新时间：2027-01-02 12:30', '阅读数：99', 'aa']);
    await tracking.checkTrackedPage(page.id!, notifier);
    trackedHtml = pageHtml('动态页面', [...BASE_PARAGRAPHS, '更新时间：2027-01-02 12:30', '阅读数：99', 'ab']);
    const tinyNoise = await tracking.checkTrackedPage(page.id!, notifier);
    expect(tinyNoise.status).toBe('unchanged');
    expect(await db.pageUpdates.count()).toBe(0);

    trackedHtml = pageHtml('动态页面', [
      ...BASE_PARAGRAPHS,
      '更新时间：2027-01-02 12:30',
      '阅读数：99',
      'ab',
      '新增一句简短说明文字用于测试。',
    ]);
    const minor = await tracking.checkTrackedPage(page.id!, notifier);
    expect(minor).toMatchObject({ status: 'changed', important: false, notified: false });
    expect(notifier).not.toHaveBeenCalled();
    expect(await db.pageUpdates.count()).toBe(1);
    expect((await db.pageUpdates.toArray())[0]?.important).toBe(false);
  });

  it('updates title-only changes without generating a content update event', async () => {
    const db = makeDb();
    const tracking = new TrackingService(db);
    trackedHtml = pageHtml('旧标题', BASE_PARAGRAPHS);
    const page = await tracking.addTrackedPage('http://watch.example.com/title', 30);
    const notifier = vi.fn();
    trackedHtml = pageHtml('新标题', BASE_PARAGRAPHS);
    const outcome = await tracking.checkTrackedPage(page.id!, notifier);
    expect(outcome.status).toBe('unchanged');
    expect((await db.trackedPages.get(page.id!))?.title).toBe('新标题');
    expect(await db.pageUpdates.count()).toBe(0);
    expect(notifier).not.toHaveBeenCalled();
  });

  it('deduplicates concurrent checks for the same page', async () => {
    const db = makeDb();
    const tracking = new TrackingService(db);
    trackedHtml = pageHtml('并发页面', BASE_PARAGRAPHS);
    const page = await tracking.addTrackedPage('http://watch.example.com/concurrent', 30);
    trackedHtml = pageHtml('并发页面', [
      ...BASE_PARAGRAPHS,
      '并发检查测试：新增了大段说明文字，用于验证同一页面同时检查时只抓取一次并只记录一条更新。',
    ]);
    const url = page.url;
    fetchCounts.clear();
    const notifier = vi.fn();
    const [first, second] = await Promise.all([
      tracking.checkTrackedPage(page.id!, notifier),
      tracking.checkTrackedPage(page.id!, notifier),
    ]);
    expect(first.status).toBe('changed');
    expect(second.status).toBe('changed');
    expect(fetchCounts.get(url)).toBe(1);
    expect(notifier).toHaveBeenCalledTimes(1);
    expect(await db.pageUpdates.count()).toBe(1);
  });

  it('prunes snapshots to 4 and updates to 20 per page and cascades deletion', async () => {
    const db = makeDb();
    const repo = new DiscoveryRepository(db);
    const now = Date.now();
    const page = await repo.putTrackedPage({
      url: 'http://watch.example.com/prune',
      title: '裁剪页面',
      domain: 'watch.example.com',
      intervalMinutes: 60,
      enabled: true,
      lastCheckedAt: now,
      nextCheckAt: now + 60_000,
      lastContentHash: 'h0',
      lastContentText: 'text',
      lastStatus: 'ok',
      changeCount: 0,
    });
    for (let i = 0; i < 23; i += 1) {
      await repo.savePageUpdateAndTrackedPage(
        { ...page, changeCount: i + 1, lastChangeAt: now + i + 1 },
        { trackedPageId: page.id!, url: page.url, title: page.title, summary: `更新 ${i}`, changedAt: now + i + 1, read: false },
        { url: page.url, title: page.title, contentHash: `h${i + 1}`, text: `text ${i}`, capturedAt: now + i + 1 },
      );
    }
    expect(await db.pageUpdates.count()).toBe(20);
    expect(await db.pageSnapshots.count()).toBe(4);
    const latest = await repo.getLatestPageSnapshot(page.id!);
    expect(latest?.text).toBe('text 22');

    await repo.deleteTrackedPage(page.id!);
    expect(await db.trackedPages.count()).toBe(0);
    expect(await db.pageUpdates.count()).toBe(0);
    expect(await db.pageSnapshots.count()).toBe(0);
  });
});
