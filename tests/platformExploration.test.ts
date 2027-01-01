import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { DiscoveryService } from '../services/discoveryService';
import { HistoryRepository } from '../database/historyRepository';
import { DiscoveryRepository } from '../database/discoveryRepository';
import {
  buildPlatformExplorations,
  getExplorationPlatform,
  isKnownNoFeedPlatformDomain,
} from '../analysis/platformExploration';
import type { InterestProfile } from '../analysis/interestProfile';
import type { TopicPageRecord, TopicRecord } from '../types';

let seq = 0;
const dbs: WebMemoryDatabase[] = [];
function makeDb() {
  const db = new WebMemoryDatabase(`PlatformExploration_${Date.now()}_${seq++}`);
  dbs.push(db);
  return db;
}

let crawlAllowed = true;
let fetchCalls: string[] = [];
let searchHtml = '';

function makeTopicAndPage(now: number): { topic: Omit<TopicRecord, 'id'>; page: Omit<TopicPageRecord, 'id' | 'topicId'> } {
  return {
    topic: {
      key: 't_ai',
      title: 'AI 编程',
      isCustomTitle: false,
      keywords: ['ai', '编程'],
      centroid: { ai: 0.6, 编程: 0.4 },
      status: 'active',
      goalNote: '',
      firstActiveAt: now - 86_400_000,
      lastActiveAt: now - 1000,
      pageCount: 1,
      uniqueUrlCount: 1,
      totalDwellMs: 60_000,
      unresolvedSearches: 0,
      heatScore: 60,
      topQueries: [],
      createdAt: now - 86_400_000,
      updatedAt: now - 1000,
    },
    page: {
      url: 'https://www.xiaohongshu.com/explore/ai-note',
      canonicalUrl: 'https://www.xiaohongshu.com/explore/ai-note',
      title: 'AI 编程实战笔记 - 小红书',
      domain: 'www.xiaohongshu.com',
      similarity: 1,
      valueScore: 80,
      valueReasons: [],
      dwellMs: 60_000,
      visitCount: 2,
      lastVisitTime: now - 1000,
      searchQueries: [],
      isKeyPage: true,
      isSearchPage: false,
      updatedAt: now - 1000,
    },
  };
}

beforeEach(() => {
  crawlAllowed = true;
  fetchCalls = [];
  searchHtml = '';
  vi.stubGlobal('navigator', { language: 'en-US', languages: ['en-US'] });
  vi.stubGlobal('chrome', {
    permissions: {
      contains: async () => crawlAllowed,
      request: async () => crawlAllowed,
    },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchCalls.push(url);
      if (searchHtml && url.includes('duckduckgo.com/html')) {
        return new Response(searchHtml, { status: 200, headers: { 'content-type': 'text/html' } });
      }
      return new Response('not found', { status: 404 });
    }),
  );
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

describe('Platform exploration helpers', () => {
  it('recognizes built-in no-feed platforms and their subdomains', () => {
    expect(getExplorationPlatform('xiaohongshu')).toMatchObject({
      name: '小红书',
      primaryDomain: 'xiaohongshu.com',
    });
    expect(isKnownNoFeedPlatformDomain('www.xiaohongshu.com')).toBe(true);
    expect(isKnownNoFeedPlatformDomain('v.douyin.com')).toBe(true);
    expect(isKnownNoFeedPlatformDomain('xhslink.com')).toBe(true);
    expect(isKnownNoFeedPlatformDomain('notxiaohongshu.com')).toBe(false);
    expect(isKnownNoFeedPlatformDomain('example.com')).toBe(false);
    expect(getExplorationPlatform('unknown')).toBeUndefined();
  });

  it('builds keyword search entries from the local profile and filters low-frequency platforms', () => {
    const profile: InterestProfile = {
      termWeights: { ai: 0.5, 编程: 0.5 },
      negativeWeights: {},
      topicVectors: [
        { key: 'custom_0', title: 'AI 编程', weight: 1.4, vector: {}, confidence: 1, evidence: '' },
        { key: 'custom_1', title: '露营装备', weight: 1.2, vector: {}, confidence: 1, evidence: '' },
      ],
      unresolvedQueries: [{ query: '向量数据库选型', count: 3, terms: ['向量', '数据库'] }],
      preferredDomains: {},
    };
    const cards = buildPlatformExplorations(profile, {
      xiaohongshu: {
        visitCount: 12,
        pageCount: 4,
        lastVisitTime: 2000,
        recentTitles: ['露营装备清单 - 小红书'],
      },
      douyin: {
        visitCount: 8,
        pageCount: 3,
        lastVisitTime: 3000,
        recentTitles: ['AI 编程技巧 - 抖音'],
      },
      zhihu: {
        visitCount: 1,
        pageCount: 1,
        lastVisitTime: 1000,
        recentTitles: ['单次访问 - 知乎'],
      },
    });

    expect(cards.map((card) => card.id)).toEqual(['xiaohongshu', 'douyin']);
    const xhs = cards[0]!;
    expect(xhs.keywords.length).toBeGreaterThan(0);
    expect(xhs.keywords.length).toBeLessThanOrEqual(4);
    expect(xhs.keywords.map((item) => item.query)).toContain('AI 编程');
    expect(xhs.keywords.map((item) => item.query)).toContain('露营装备');
    const keyword = xhs.keywords[0]!;
    expect(keyword.publicSearchQuery).toBe(`site:xiaohongshu.com ${keyword.query}`);
    expect(keyword.platformSearchUrl).toBe(
      `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword.query)}`,
    );
    const douyinKeyword = cards[1]!.keywords[0]!;
    expect(douyinKeyword.platformSearchUrl).toBe(
      `https://www.douyin.com/search/${encodeURIComponent(douyinKeyword.query)}`,
    );
  });

  it('falls back to tokens from recent platform page titles when the profile is empty', () => {
    const cards = buildPlatformExplorations(null, {
      douyin: {
        visitCount: 3,
        pageCount: 2,
        lastVisitTime: 1000,
        recentTitles: ['露营装备清单分享 - 抖音', '露营装备选购指南 - 抖音'],
      },
    });
    expect(cards).toHaveLength(1);
    expect(cards[0]!.keywords.length).toBeGreaterThan(0);
    expect(cards[0]!.keywords.every((item) => !/抖音|douyin/i.test(item.query))).toBe(true);
  });
});

describe('DiscoveryService local platform explorations', () => {
  it('generates Xiaohongshu and Douyin cards from local history without any network request', async () => {
    const db = makeDb();
    const discovery = new DiscoveryService(db);
    const now = Date.now();
    const { topic, page } = makeTopicAndPage(now);
    await db.topics.put({ ...topic });
    const topicId = (await db.topics.toArray())[0]!.id!;
    await db.topicPages.put({ ...page, topicId });
    await discovery.updatePreferences({ customInterests: ['露营装备'] });

    const history = new HistoryRepository(db);
    await history.upsertBatch([
      {
        url: 'https://www.xiaohongshu.com/explore/ai-note',
        title: 'AI 编程实战笔记 - 小红书',
        domain: 'www.xiaohongshu.com',
        visitCount: 5,
        lastVisitTime: now - 3600_000,
        firstVisitTime: now - 86400_000,
      },
      {
        url: 'https://www.xiaohongshu.com/explore/camping-note',
        title: '露营装备清单 - 小红书',
        domain: 'www.xiaohongshu.com',
        visitCount: 4,
        lastVisitTime: now - 7200_000,
        firstVisitTime: now - 86400_000,
      },
      {
        url: 'https://www.douyin.com/video/ai-tips',
        title: 'AI 编程技巧 - 抖音',
        domain: 'www.douyin.com',
        visitCount: 6,
        lastVisitTime: now - 1800_000,
        firstVisitTime: now - 86400_000,
      },
      {
        url: 'https://www.zhihu.com/question/single-visit',
        title: '只访问一次的知乎问题',
        domain: 'www.zhihu.com',
        visitCount: 1,
        lastVisitTime: now - 1800_000,
        firstVisitTime: now - 86400_000,
      },
      {
        url: 'https://www.xiaohongshu.com/explore/old-note',
        title: '很久以前的旧笔记 - 小红书',
        domain: 'www.xiaohongshu.com',
        visitCount: 50,
        lastVisitTime: now - 200 * 86_400_000,
        firstVisitTime: now - 210 * 86_400_000,
      },
    ]);

    const overview = await discovery.getOverview();
    expect(fetchCalls).toHaveLength(0);
    const cards = overview.platformExplorations ?? [];
    expect(cards.map((card) => card.id)).toEqual(['xiaohongshu', 'douyin']);
    expect(cards[0]).toMatchObject({
      id: 'xiaohongshu',
      name: '小红书',
      domain: 'xiaohongshu.com',
      visitCount: 9,
      pageCount: 2,
    });
    expect(cards[1]).toMatchObject({
      id: 'douyin',
      name: '抖音',
      domain: 'douyin.com',
      visitCount: 6,
      pageCount: 1,
    });
    expect(cards[0]!.keywords.map((item) => item.query)).toContain('AI 编程');
    expect(cards[0]!.keywords.map((item) => item.query)).toContain('露营装备');
    expect(cards.some((card) => card.id === 'zhihu')).toBe(false);
  });

  it('runs a confirmed site-scoped public search for a platform keyword and stores new candidates', async () => {
    const db = makeDb();
    const discovery = new DiscoveryService(db);
    const now = Date.now();
    const { topic, page } = makeTopicAndPage(now);
    await db.topics.put({ ...topic });
    const topicId = (await db.topics.toArray())[0]!.id!;
    await db.topicPages.put({ ...page, topicId });
    await new HistoryRepository(db).upsertBatch([
      {
        url: 'https://www.xiaohongshu.com/explore/ai-note',
        title: 'AI 编程实战笔记 - 小红书',
        domain: 'www.xiaohongshu.com',
        visitCount: 5,
        lastVisitTime: now - 3600_000,
      },
    ]);

    searchHtml = `<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent('https://www.xiaohongshu.com/explore/new-ai-post')}">AI 编程新实战分享</a>`;
    const result = await discovery.runPlatformExplorationSearch('xiaohongshu', 'AI 编程');
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0]).toContain(
      `q=${encodeURIComponent('site:xiaohongshu.com AI 编程')}`,
    );
    expect(result.saved).toBeGreaterThan(0);
    const stored = await db.recommendations.toArray();
    expect(stored.some((item) => item.url === 'https://www.xiaohongshu.com/explore/new-ai-post')).toBe(true);

    await expect(discovery.runPlatformExplorationSearch('unknown' as never, 'AI')).rejects.toThrow('未知的探索平台');
    await expect(discovery.runPlatformExplorationSearch('xiaohongshu', '   ')).rejects.toThrow('请选择一个兴趣关键词');
  });

  it('skips known no-RSS platforms when probing auto-discovered feeds', async () => {
    const db = makeDb();
    const discovery = new DiscoveryService(db);
    const now = Date.now();
    const { topic, page } = makeTopicAndPage(now);
    await db.topics.put({ ...topic });
    const topicId = (await db.topics.toArray())[0]!.id!;
    await db.topicPages.put({ ...page, topicId });

    const feeds = new DiscoveryRepository(db);
    await feeds.upsertFeed({
      url: 'https://feeds.example.com/feed.xml',
      siteUrl: 'https://feeds.example.com',
      title: '已存在订阅源',
      domain: 'feeds.example.com',
      sourceType: 'custom',
      enabled: true,
      intervalMinutes: 60,
      lastFetchedAt: now,
      lastStatus: 'ok',
      lastError: '',
      itemCount: 1,
    });

    const added = await discovery.discoverAutoFeeds(5);
    expect(added).toBe(0);
    expect(fetchCalls.some((url) => url.includes('xiaohongshu.com'))).toBe(false);
  });
});
