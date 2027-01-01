import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { DiscoveryService } from '../services/discoveryService';
import { DiscoveryRepository } from '../database/discoveryRepository';
import { buildInterestProfile } from '../analysis/interestProfile';
import { makeExternalId, scoreCandidates, selectDiverseRecommendations } from '../analysis/discoveryScoring';
import { classifyContentCategory } from '../analysis/categories';
import { DEFAULT_DISCOVERY_SOURCES } from '../services/discoverConfig';
import type { RecommendationRecord, TopicBundle } from '../types';

let seq = 0;
const dbs: WebMemoryDatabase[] = [];
function makeDb() {
  const db = new WebMemoryDatabase(`DiscoverFeatures_${Date.now()}_${seq++}`);
  dbs.push(db);
  return db;
}

let crawlAllowed = true;
let serveDefaultFeed = false;
const fetchCounts = new Map<string, number>();

function makeBundle(): TopicBundle {
  const now = Date.now();
  return {
    topic: {
      id: 1,
      key: 't_vec',
      title: '向量数据库 · Milvus',
      keywords: ['向量', '数据库', 'milvus', '检索'],
      centroid: { '向量': 0.4, '数据库': 0.3, 'milvus': 0.3 },
      status: 'active',
      goalNote: '对比 Milvus 与 Qdrant',
      firstActiveAt: now - 86_400_000,
      lastActiveAt: now,
      pageCount: 2,
      uniqueUrlCount: 1,
      totalDwellMs: 1000,
      unresolvedSearches: 0,
      heatScore: 80,
      topQueries: [],
      createdAt: now - 86_400_000,
      updatedAt: now,
    },
    pages: [
      {
        id: 1,
        topicId: 1,
        url: 'https://milvus.io/docs',
        canonicalUrl: 'https://milvus.io/docs',
        title: 'Milvus 向量数据库文档',
        domain: 'milvus.io',
        similarity: 1,
        valueScore: 80,
        valueReasons: [],
        dwellMs: 1000,
        visitCount: 2,
        lastVisitTime: now,
        searchQueries: [],
        isKeyPage: true,
        isSearchPage: false,
        updatedAt: now,
      },
    ],
  };
}

function feedXml(): string {
  return `<?xml version="1.0"?><rss><channel><title>测试订阅源</title>
    <item><title>向量数据库检索优化新方法</title><link>https://blog.example.com/vector-search</link><description>向量检索与索引优化实践</description></item>
  </channel></rss>`;
}

function defaultFeedXml(): string {
  return `<?xml version="1.0"?><rss><channel><title>Hacker News</title>
    <item><title>Show HN: 本地知识库检索工具的新实践</title><link>https://news.example.com/show-hn-local-memory</link><description>一个本地优先的检索与整理工具</description><pubDate>${new Date().toUTCString()}</pubDate></item>
  </channel></rss>`;
}

beforeEach(() => {
  crawlAllowed = true;
  serveDefaultFeed = false;
  fetchCounts.clear();
  vi.stubGlobal('chrome', {
    permissions: {
      contains: async () => crawlAllowed,
      request: async () => crawlAllowed,
    },
  });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    fetchCounts.set(url, (fetchCounts.get(url) ?? 0) + 1);
    if (url.endsWith('/feed.xml')) {
      return new Response(feedXml(), { status: 200, headers: { 'content-type': 'application/rss+xml' } });
    }
    if (serveDefaultFeed && url === DEFAULT_DISCOVERY_SOURCES[0]!.url) {
      return new Response(defaultFeedXml(), { status: 200, headers: { 'content-type': 'application/rss+xml' } });
    }
    return new Response('not found', { status: 404 });
  }));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

describe('Interest profile options and content categories', () => {
  it('supports blocked topics, custom interests and recommendation feedback signals', () => {
    const bundle = makeBundle();
    const normal = buildInterestProfile([bundle], {});
    expect(normal.topicVectors).toHaveLength(1);
    expect(Object.keys(normal.termWeights).length).toBeGreaterThan(0);

    const blocked = buildInterestProfile([bundle], {}, { blockedTopicKeys: ['t_vec'] });
    expect(blocked.topicVectors).toHaveLength(0);
    expect(Object.keys(blocked.termWeights)).toHaveLength(0);
    expect(blocked.preferredDomains).toEqual({});

    const custom = buildInterestProfile([], {}, { customInterests: ['Rust 异步编程', '   '] });
    expect(custom.topicVectors).toHaveLength(1);
    expect(custom.topicVectors[0]).toMatchObject({ key: 'custom_0', title: 'Rust 异步编程', weight: 1.4 });
    expect(Object.keys(custom.termWeights).length).toBeGreaterThan(0);

    const up = buildInterestProfile([], {}, {
      recommendationFeedback: [{ feedback: 'up', title: 'Rust 异步编程实战', summary: '深入理解运行时', sourceDomain: 'rust-lang.org' }],
    });
    expect(up.preferredDomains['rust-lang.org']).toBeCloseTo(0.4);
    expect(Object.keys(up.termWeights).length).toBeGreaterThan(0);
    expect(Object.keys(up.negativeWeights)).toHaveLength(0);

    const down = buildInterestProfile([], {}, {
      recommendationFeedback: [{ feedback: 'down', title: '娱乐八卦新闻', summary: '', sourceDomain: 'gossip.example.com' }],
    });
    expect(down.preferredDomains['gossip.example.com']).toBeCloseTo(-0.2);
    expect(Object.keys(down.negativeWeights).length).toBeGreaterThan(0);
  });

  it('classifies recommendations into simple user-facing categories', () => {
    expect(classifyContentCategory('AI 大模型向量检索新进展')).toBe('ai');
    expect(classifyContentCategory('Vue 3 与 TypeScript 前端工程化实践')).toBe('software');
    expect(classifyContentCategory('量子物理研究论文解读')).toBe('science');
    expect(classifyContentCategory('行业观察：公司融资与市场趋势')).toBe('industry');
    expect(classifyContentCategory('周末露营烧烤清单')).toBe('other');
    expect(classifyContentCategory('', '', '人工智能与大模型')).toBe('ai');
  });
});

describe('Recommendation scoring safeguards', () => {
  it('filters unsafe URLs, deduplicates normalized titles and explains reasons in natural language', () => {
    const profile = buildInterestProfile([], {}, { customInterests: ['向量检索 数据库'] });
    const now = Date.now();
    const items = [
      {
        externalId: makeExternalId('https://blog.example.com/a'),
        url: 'https://blog.example.com/a',
        title: '向量数据库检索优化实践',
        summary: '向量检索与数据库索引调优',
        sourceTitle: '技术博客',
        sourceDomain: 'blog.example.com',
        publishedAt: now - 3_600_000,
        sourceType: 'rss' as const,
      },
      {
        externalId: makeExternalId('https://blog.example.com/b'),
        url: 'https://blog.example.com/b',
        title: '向量数据库检索优化实践！',
        summary: '重复标题但不同地址',
        sourceTitle: '技术博客',
        sourceDomain: 'blog.example.com',
        publishedAt: now - 3_600_000,
        sourceType: 'rss' as const,
      },
      {
        externalId: makeExternalId('http://127.0.0.1/internal'),
        url: 'http://127.0.0.1/internal',
        title: '向量数据库检索优化实践（内网）',
        summary: '内网地址不应被抓取或推荐',
        sourceTitle: '内网',
        sourceDomain: '127.0.0.1',
        publishedAt: now,
        sourceType: 'rss' as const,
      },
      {
        externalId: makeExternalId('https://cooking.example.com/bbq'),
        url: 'https://cooking.example.com/bbq',
        title: '周末露营烧烤食材清单',
        summary: '户外露营烧烤攻略',
        sourceTitle: '美食',
        sourceDomain: 'cooking.example.com',
        publishedAt: now,
        sourceType: 'rss' as const,
      },
    ];
    const scored = scoreCandidates(items, profile, new Set(), now);
    expect(scored).toHaveLength(1);
    const item = scored[0]!;
    expect(item.url).toBe('https://blog.example.com/a');
    expect(item.reasons.length).toBeGreaterThan(0);
    expect(item.reasons.every((reason) => !/[%％]/.test(reason) && !reason.includes('评分') && !reason.includes('相关度'))).toBe(true);
    expect(item.relevance).toBeGreaterThanOrEqual(0);
    expect(item.relevance).toBeLessThanOrEqual(100);
  });

  it('caps recommendations from the same domain at three', () => {
    const now = Date.now();
    const base = { summary: '', sourceType: 'rss' as const, publishedAt: now, score: 80, reasons: ['和你常看的内容很接近'] };
    const scored = [
      { ...base, externalId: '1', url: 'https://a.com/1', title: '分布式数据库索引设计一', sourceDomain: 'a.com', sourceTitle: 'A' },
      { ...base, externalId: '2', url: 'https://a.com/2', title: '分布式数据库索引设计二', sourceDomain: 'a.com', sourceTitle: 'A' },
      { ...base, externalId: '3', url: 'https://a.com/3', title: '分布式数据库索引设计三', sourceDomain: 'a.com', sourceTitle: 'A' },
      { ...base, externalId: '4', url: 'https://a.com/4', title: '分布式数据库索引设计四', sourceDomain: 'a.com', sourceTitle: 'A' },
      { ...base, externalId: '5', url: 'https://b.com/5', title: '搜索引擎倒排索引结构解析', sourceDomain: 'b.com', sourceTitle: 'B' },
    ];
    const chosen = selectDiverseRecommendations(scored, 5);
    expect(chosen.filter((item) => item.sourceDomain === 'a.com').length).toBeLessThanOrEqual(3);
    expect(chosen.some((item) => item.sourceDomain === 'b.com')).toBe(true);
  });
});

describe('Discovery preferences, favorites and overview data', () => {
  it('requires crawl permission for discovery switches and sanitizes persisted preferences', async () => {
    const db = makeDb();
    const discovery = new DiscoveryService(db);
    crawlAllowed = false;

    await expect(discovery.updatePreferences({ discoveryEnabled: true })).rejects.toThrow('授权网站抓取权限');
    await expect(discovery.updatePreferences({ autoDiscoveryEnabled: true })).rejects.toThrow('授权网站抓取权限');
    await expect(discovery.setEnabled(true)).rejects.toThrow('授权网站抓取权限');

    const prefs = await discovery.updatePreferences({
      updateNotificationsEnabled: false,
      viewMode: 'list',
      defaultSearchEngine: 'bing',
      followingDefaultInterval: 1,
      blockedTopicKeys: ['t1', 't1', '   ', 'x'.repeat(200)],
      customInterests: ['AI', 'AI', '', 'y'.repeat(100)],
    });
    expect(prefs.hasPermission).toBe(false);
    expect(prefs.updateNotificationsEnabled).toBe(false);
    expect(prefs.viewMode).toBe('list');
    expect(prefs.defaultSearchEngine).toBe('bing');
    expect(prefs.followingDefaultInterval).toBe(5);
    expect(prefs.blockedTopicKeys).toEqual(['t1', 'x'.repeat(120)]);
    expect(prefs.customInterests).toEqual(['AI', 'y'.repeat(40)]);

    const clamped = await discovery.updatePreferences({
      followingDefaultInterval: 99999,
      customInterests: Array.from({ length: 25 }, (_, i) => `主题${i}`),
      viewMode: 'weird' as never,
      defaultSearchEngine: 'google' as never,
    });
    expect(clamped.followingDefaultInterval).toBe(10_080);
    expect(clamped.customInterests).toHaveLength(20);
    expect(clamped.viewMode).toBe('card');
    expect(clamped.defaultSearchEngine).toBe('duckduckgo');

    crawlAllowed = true;
    const enabled = await discovery.updatePreferences({ discoveryEnabled: true, autoDiscoveryEnabled: false });
    expect(enabled).toMatchObject({ discoveryEnabled: true, autoDiscoveryEnabled: false, hasPermission: true });
    await discovery.setViewMode('list');
    expect((await discovery.getPreferences()).viewMode).toBe('list');
  });

  it('treats crawl permission as the only switch instead of asking users to toggle features', async () => {
    const db = makeDb();
    const discovery = new DiscoveryService(db);

    // 没有抓取权限：发现功能不启用，也不会偷偷写入设置。
    crawlAllowed = false;
    expect((await discovery.getOverview()).enabled).toBe(false);

    // 有抓取授权且从未写过 discoveryEnabled（界面上已没有这个开关）：功能直接视为开启。
    crawlAllowed = true;
    expect((await discovery.getOverview()).enabled).toBe(true);
    await expect(discovery.runScheduledRefresh()).resolves.toBeTypeOf('boolean');
  });

  it('bootstraps first-run content automatically without a manual refresh, throttled by cooldown', async () => {
    const db = makeDb();
    const discovery = new DiscoveryService(db);

    crawlAllowed = false;
    expect((await discovery.bootstrapIfEmpty()).ran).toBe(false);

    crawlAllowed = true;
    const first = await discovery.bootstrapIfEmpty();
    expect(first.ran).toBe(true);

    // 冷却期内再次进入页面不应重复打网络
    const second = await discovery.bootstrapIfEmpty();
    expect(second.ran).toBe(false);
  });

  it('persists favorites and keeps them when clearing recommendation cache', async () => {
    const db = makeDb();
    const discovery = new DiscoveryService(db);
    const now = Date.now();
    const input = {
      externalId: 'ext_fav_1',
      url: 'https://example.com/fav',
      title: '收藏的文章',
      summary: '摘要内容',
      sourceTitle: '示例站',
      sourceDomain: 'example.com',
      publishedAt: now - 1000,
      sourceType: 'rss' as const,
      matchedTopicTitle: '向量数据库',
    };
    const saved = await discovery.setFavorite(input, true);
    expect(saved?.id).toBeDefined();
    const overview = await discovery.getOverview();
    expect(overview.favorites).toHaveLength(1);
    expect(overview.favorites[0]).toMatchObject({ externalId: 'ext_fav_1', title: '收藏的文章', matchedTopicTitle: '向量数据库' });

    await db.recommendations.put({
      externalId: 'rec_1',
      url: 'https://example.com/rec',
      title: '推荐缓存',
      summary: '',
      sourceTitle: '示例站',
      sourceDomain: 'example.com',
      publishedAt: now,
      sourceType: 'rss',
      score: 80,
      reasons: ['和你的兴趣接近'],
      discoveredAt: now,
      fetchedAt: now,
    });
    await discovery.clearRecommendationCache();
    expect(await db.recommendations.count()).toBe(0);
    expect((await discovery.getOverview()).favorites).toHaveLength(1);

    await discovery.setFavorite(input, false);
    expect(await db.favorites.count()).toBe(0);
    expect((await discovery.getOverview()).favorites).toHaveLength(0);
  });

  it('computes overview stats from stored data and hides blocked or downvoted items', async () => {
    const db = makeDb();
    const discovery = new DiscoveryService(db);
    const now = Date.now();
    const makeRec = (overrides: Omit<Partial<RecommendationRecord>, 'id'>): Omit<RecommendationRecord, 'id'> => ({
      externalId: 'r',
      url: 'https://example.com/item',
      title: '文章',
      summary: '',
      sourceTitle: '来源',
      sourceDomain: 'example.com',
      publishedAt: now - 3_600_000,
      sourceType: 'rss',
      score: 50,
      relevance: 50,
      reasons: ['和你的阅读兴趣很接近'],
      discoveredAt: now,
      fetchedAt: now,
      ...overrides,
    });
    await db.recommendations.bulkPut([
      makeRec({ externalId: 'r1', url: 'https://a.example.com/1', sourceDomain: 'a.example.com', score: 70, topicKey: 't1', matchedTopicTitle: '主题一', publishedAt: now - 3_600_000 }),
      makeRec({ externalId: 'r2', url: 'https://b.example.com/2', sourceDomain: 'b.example.com', score: 30, topicKey: 't2', publishedAt: now - 3 * 86_400_000, discoveredAt: now - 2 * 86_400_000, fetchedAt: now - 2 * 86_400_000 }),
      makeRec({ externalId: 'r3', url: 'https://c.example.com/3', sourceDomain: 'c.example.com', score: 80, feedback: 'up', topicKey: 't3', publishedAt: now - 7_200_000 }),
      makeRec({ externalId: 'r4', url: 'https://d.example.com/4', sourceDomain: 'd.example.com', score: 95, feedback: 'down', topicKey: 't4' }),
    ]);
    await db.pageUpdates.bulkPut([
      { trackedPageId: 1, url: 'https://a.example.com/page', title: '页面更新', summary: '重要更新内容', changedAt: now, read: false, important: true },
      { trackedPageId: 1, url: 'https://a.example.com/page', title: '页面更新', summary: '已读更新', changedAt: now - 1000, read: true, important: false },
    ]);

    const before = await discovery.getOverview();
    expect(before.recommendations.map((r) => r.externalId).sort()).toEqual(['r1', 'r2', 'r3']);
    expect(before.recommendations.find((r) => r.externalId === 'r3')?.score).toBe(92);
    expect(before.stats.unreadUpdates).toBe(1);
    expect(before.stats.featuredCount).toBe(2);
    expect(before.stats.freshCount).toBe(2);
    expect(before.stats.totalStored).toBe(4);
    expect(before.stats.discoveredToday).toBe(3);
    expect(before.latestUnreadUpdate).toMatchObject({ title: '页面更新', important: true, read: false });

    await discovery.updatePreferences({ blockedTopicKeys: ['t1'], customInterests: ['AI 编程'] });
    const after = await discovery.getOverview();
    expect(after.recommendations.some((r) => r.externalId === 'r1')).toBe(false);
    expect(after.stats.featuredCount).toBe(1);
    expect(after.stats.freshCount).toBe(1);
    expect(after.blockedTopicKeys).toEqual(['t1']);
    expect(after.customInterests).toEqual(['AI 编程']);
  });
});

describe('Scheduled discovery refresh', () => {
  it('skips scheduled refresh when auto discovery is off and enforces the auto refresh interval', async () => {
    const db = makeDb();
    const discovery = new DiscoveryService(db);
    const repo = new DiscoveryRepository(db);
    const now = Date.now();
    await repo.upsertFeed({
      url: 'https://feeds.example.com/feed.xml',
      siteUrl: 'https://feeds.example.com',
      title: '订阅源',
      domain: 'feeds.example.com',
      sourceType: 'custom',
      enabled: true,
      intervalMinutes: 60,
      lastFetchedAt: now - 2 * 3_600_000,
      lastStatus: 'ok',
      lastError: '',
      itemCount: 1,
    });
    await discovery.updatePreferences({ discoveryEnabled: true, autoDiscoveryEnabled: false });
    fetchCounts.clear();
    expect(await discovery.runScheduledRefresh()).toBe(false);
    expect(fetchCounts.size).toBe(0);

    await discovery.updatePreferences({ autoDiscoveryEnabled: true });
    expect(await discovery.runScheduledRefresh()).toBe(true);
    expect(fetchCounts.get('https://feeds.example.com/feed.xml')).toBe(1);
    expect(await discovery.getPreferences()).toMatchObject({ discoveryEnabled: true, autoDiscoveryEnabled: true });
    expect(await discovery.runScheduledRefresh()).toBe(false);
  });

  it('skips feeds that are not due when force is false', async () => {
    const db = makeDb();
    const discovery = new DiscoveryService(db);
    const repo = new DiscoveryRepository(db);
    const now = Date.now();
    const feed = await repo.upsertFeed({
      url: 'https://fresh.example.com/feed.xml',
      siteUrl: 'https://fresh.example.com',
      title: '刚刷新过的订阅源',
      domain: 'fresh.example.com',
      sourceType: 'custom',
      enabled: true,
      intervalMinutes: 60,
      lastFetchedAt: now - 5 * 60_000,
      lastStatus: 'ok',
      lastError: '',
      itemCount: 1,
    });
    fetchCounts.clear();
    const skipped = await discovery.refreshFeedsAndScore(10, { force: false });
    expect(skipped).toMatchObject({ feedsChecked: 0, feedsFailed: 0, scoredSaved: 0 });
    expect(fetchCounts.size).toBe(0);

    await repo.updateFeed(feed.id!, { lastFetchedAt: now - 2 * 3_600_000 });
    const refreshed = await discovery.refreshFeedsAndScore(10, { force: false });
    expect(refreshed.feedsChecked).toBe(1);
    const [updatedFeed] = await repo.listFeeds();
    expect(updatedFeed!.lastFetchedAt).toBeGreaterThan(now - 60_000);
  });

  it('seeds curated public sources when no feed exists and returns fallback recommendations', async () => {
    const db = makeDb();
    const discovery = new DiscoveryService(db);
    serveDefaultFeed = true;
    await discovery.updatePreferences({ discoveryEnabled: true, autoDiscoveryEnabled: true });

    const refreshed = await discovery.refreshFeedsAndScore(12, { discoverSources: true });
    expect(refreshed.discoveredSources).toBeGreaterThanOrEqual(1);
    expect(refreshed.feedsChecked).toBeGreaterThanOrEqual(1);
    const feeds = await new DiscoveryRepository(db).listFeeds();
    expect(
      feeds.some((feed) => feed.url === DEFAULT_DISCOVERY_SOURCES[0]!.url && feed.sourceType === 'auto'),
    ).toBe(true);

    const overview = await discovery.getOverview();
    expect(overview.recommendations.length).toBeGreaterThan(0);
    expect(overview.recommendations[0]!.reasons.length).toBeGreaterThan(0);
  });

  it('fetches newly seeded default sources in the same scheduled refresh', async () => {
    const db = makeDb();
    const discovery = new DiscoveryService(db);
    serveDefaultFeed = true;
    await discovery.updatePreferences({ discoveryEnabled: true, autoDiscoveryEnabled: true });

    expect(await discovery.runScheduledRefresh()).toBe(true);
    const overview = await discovery.getOverview();
    expect(overview.feeds.length).toBeGreaterThan(0);
    expect(overview.recommendations.length).toBeGreaterThan(0);
  });
});
