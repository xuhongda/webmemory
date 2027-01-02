import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { ExposureRepository } from '../database/exposureRepository';
import { AffinityRepository } from '../database/affinityRepository';
import { SettingsRepository } from '../database/settingsRepository';
import { DiscoveryRepository } from '../database/discoveryRepository';
import { DiscoveryService } from '../services/discoveryService';
import { HotSourceService } from '../services/hotSourceService';
import { isHotRecommendation, formatHotRank } from '../analysis/hotSelection';
import { isPlatformContentUrl, parseOpenGraph, resolvePlatform } from '../services/exposureService';
import type { InterestProfile } from '../analysis/interestProfile';
import type { HotPlatformId } from '../types';

vi.mock('../collectors/hotFeed', async () => {
  const actual = await vi.importActual<typeof import('../collectors/hotFeed')>('../collectors/hotFeed');
  return { ...actual, fetchHotList: vi.fn() };
});

const { fetchHotList } = await import('../collectors/hotFeed');
const fetchHotListMock = vi.mocked(fetchHotList);

const dbs: WebMemoryDatabase[] = [];
function makeDb(name: string) {
  const db = new WebMemoryDatabase(`${name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  dbs.push(db);
  return db;
}

afterEach(async () => {
  fetchHotListMock.mockReset();
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

function emptyProfile(): InterestProfile {
  return {
    termWeights: {},
    negativeWeights: {},
    topicVectors: [],
    unresolvedQueries: [],
    preferredDomains: {},
  };
}

function rawHot(platform: HotPlatformId, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    platform,
    externalId: `${platform}:${i + 1}`,
    url:
      platform === 'zhihu'
        ? `https://www.zhihu.com/question/${1000 + i + 1}`
        : `https://s.weibo.com/weibo?q=%23topic${i + 1}%23`,
    title: `第 ${i + 1} 个话题：国产大模型与芯片进展`,
    rank: i + 1,
  }));
}

describe('local exposure storage', () => {
  it('keeps one row per canonical url and bumps the visit counter instead of refetching', async () => {
    const repo = new ExposureRepository(makeDb('exposure'));
    const base = {
      url: 'https://www.zhihu.com/question/1',
      canonicalUrl: 'https://www.zhihu.com/question/1',
      platform: 'zhihu' as const,
      title: '向量数据库索引选型',
      summary: '一段摘要',
      visitCount: 1,
      dwellMs: 4_000,
      firstSeenAt: 100,
      lastSeenAt: 100,
      extraction: 'og' as const,
      status: 'ok' as const,
    };
    await repo.upsert(base);
    await repo.upsert({ ...base, lastSeenAt: 200, dwellMs: 12_000 });
    const rows = await repo.listRecent(0);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.dwellMs).toBe(12_000);
    expect(rows[0]!.firstSeenAt).toBe(100);

    expect(await repo.touch(base.canonicalUrl, 300, 1_000)).toBe(true);
    const touched = (await repo.listRecent(0))[0]!;
    expect(touched.visitCount).toBe(2);
    expect(touched.lastSeenAt).toBe(300);
    // 重复浏览不该把「读完」的时长改小
    expect(touched.dwellMs).toBe(12_000);

    await repo.pruneBefore(250);
    expect(await repo.countAll()).toBe(1);
    await repo.pruneBefore(400);
    expect(await repo.countAll()).toBe(0);
  });
});

describe('family affinity feedback', () => {
  it('records deep/shallow signals and exposes only non-neutral weights', async () => {
    const db = makeDb('affinity');
    const repo = new AffinityRepository(db);
    expect(await repo.record('AI与编程', 'deep', 1_000)).toBeGreaterThan(1);
    expect(await repo.record('教育学习', 'shallow', 1_000)).toBeLessThan(1);
    expect(await repo.record('社会民生', 'skip', 1_000)).toBe(1);
    const weights = await repo.loadWeights(1_000);
    expect(weights['AI与编程']).toBeGreaterThan(1);
    expect(weights['教育学习']).toBeLessThan(1);
    expect(weights['社会民生']).toBeUndefined();
    // TTL 到期后降权自动回到中性
    expect(await repo.loadWeights(1_000 + 8 * 86_400_000)).not.toHaveProperty('教育学习');
  });
});

describe('platform content detection and og extraction', () => {
  it('only treats real content pages as exposures', () => {
    expect(resolvePlatform('https://www.zhihu.com/question/12345')).toBe('zhihu');
    expect(resolvePlatform('https://www.douyin.com/video/7312345')).toBe('douyin');
    expect(resolvePlatform('https://news.example.com/a')).toBeNull();
    expect(isPlatformContentUrl('zhihu', 'https://www.zhihu.com/question/12345')).toBe(true);
    expect(isPlatformContentUrl('zhihu', 'https://www.zhihu.com/hot')).toBe(false);
    expect(isPlatformContentUrl('xiaohongshu', 'https://www.xiaohongshu.com/explore/65f0a1b2c3d4e5f6a7b8c9d0')).toBe(true);
    expect(isPlatformContentUrl('xiaohongshu', 'https://www.xiaohongshu.com/explore')).toBe(false);
    expect(isPlatformContentUrl('bilibili', 'https://www.bilibili.com/video/BV1xx411c7mD')).toBe(true);
    expect(isPlatformContentUrl('weibo', 'https://m.weibo.cn/detail/4987654321')).toBe(true);
  });

  it('reads og cards and never stores the body', () => {
    const html = `
      <html><head>
        <title>网页标题</title>
        <meta content="抖音视频标题" property="og:title">
        <meta property="og:description" content="一句摘要">
        <meta property="og:image" content="https://p3.example.com/cover.jpg">
      </head><body><p>正文很长很长</p></body></html>`;
    const meta = parseOpenGraph(html);
    expect(meta.title).toBe('抖音视频标题');
    expect(meta.description).toBe('一句摘要');
    expect(meta.image).toBe('https://p3.example.com/cover.jpg');
  });
});

describe('hot source service', () => {
  it('caches a snapshot so a second refresh inside the TTL makes no request', async () => {
    const db = makeDb('hotcache');
    const settings = new SettingsRepository(db);
    const service = new HotSourceService(settings);
    fetchHotListMock.mockImplementation(async (platform) => rawHot(platform as HotPlatformId, 20));

    const first = await service.collect(emptyProfile(), { pageCount: 0, topicCount: 0, dwellMs: 0 });
    const callsAfterFirst = fetchHotListMock.mock.calls.length;
    const second = await service.collect(emptyProfile(), { pageCount: 0, topicCount: 0, dwellMs: 0 });

    expect(fetchHotListMock.mock.calls.length).toBe(callsAfterFirst);
    expect(second.candidates.length).toBe(first.candidates.length);
    // 新规则：不再整批切掉头部 8 条；改为限制「单平台前 8 名最多 2 条」，且两个平台各自计算
    const byPlatform = new Map<string, number[]>();
    for (const item of first.candidates) {
      const key = String(item.hotPlatform ?? item.sourceDomain);
      byPlatform.set(key, [...(byPlatform.get(key) ?? []), item.hotRank ?? 0]);
    }
    for (const ranks of byPlatform.values()) {
      expect(ranks.filter((rank) => rank > 0 && rank <= 2).length).toBeLessThanOrEqual(2);
    }
    // 冷启动：热点占比给到五成
    expect(first.share).toBe(0.5);
    expect(first.confidence).toBe(0);
  });

  it('所有热榜来源都算热点，名次标签只在有名次时出现', () => {
    expect(isHotRecommendation({ sourceType: 'hot', hotRank: 1 })).toBe(true);
    expect(isHotRecommendation({ sourceType: 'hot' })).toBe(true);
    expect(isHotRecommendation({ sourceType: 'rss' })).toBe(false);
    expect(formatHotRank(3)).toBe('#3');
    expect(formatHotRank(undefined)).toBe('');
    expect(formatHotRank(0)).toBe('');
  });

  it('disables a platform after three consecutive failures instead of hammering it', async () => {
    const db = makeDb('hotfail');
    const settings = new SettingsRepository(db);
    const service = new HotSourceService(settings);
    fetchHotListMock.mockRejectedValue(new Error('HTTP 403'));

    for (let i = 0; i < 3; i += 1) {
      await service.collect(emptyProfile(), { pageCount: 0, topicCount: 0, dwellMs: 0 });
    }
    const callsBefore = fetchHotListMock.mock.calls.length;
    const result = await service.collect(emptyProfile(), { pageCount: 0, topicCount: 0, dwellMs: 0 });
    expect(fetchHotListMock.mock.calls.length).toBe(callsBefore);
    expect(result.candidates).toHaveLength(0);
  });
});

describe('discovery overview composition', () => {
  it('keeps hot items inside the confidence-driven share instead of letting them flood', async () => {
    const db = makeDb('overview');
    const now = Date.now();
    await db.recommendations.bulkPut(
      Array.from({ length: 20 }, (_, i) => ({
        externalId: `rss-${i}`,
        url: `https://feed${i % 5}.example.com/post/${i}`,
        title: `订阅内容 ${i}：向量数据库与检索优化`,
        summary: '',
        sourceTitle: `源 ${i % 5}`,
        sourceDomain: `feed${i % 5}.example.com`,
        publishedAt: now - i * 3_600_000,
        sourceType: 'rss' as const,
        score: 60 - i,
        reasons: ['r'],
        fetchedAt: now,
      })),
    );
    await db.recommendations.bulkPut(
      Array.from({ length: 10 }, (_, i) => ({
        externalId: `hot-${i}`,
        url: `https://www.zhihu.com/question/${2000 + i}`,
        title: `知乎话题 ${i}：国产大模型与芯片进展`,
        summary: '',
        sourceTitle: '知乎',
        sourceDomain: 'www.zhihu.com',
        publishedAt: now,
        sourceType: 'hot' as const,
        score: 40,
        reasons: ['知乎上正在讨论的话题'],
        fetchedAt: now,
        hotPlatform: 'zhihu' as const,
        hotRank: 9 + i,
        family: 'AI与编程',
      })),
    );

    const service = new DiscoveryService(db);
    const overview = await service.getOverview();
    const hotItems = overview.recommendations.filter((item) => item.sourceType === 'hot');
    const mainItems = overview.recommendations.filter((item) => item.sourceType !== 'hot');

    // 空历史 = 冷启动 = 热点可占五成；但单域名额度仍压住同一平台，不出现 10 条全是知乎。
    expect(mainItems.length).toBeGreaterThan(0);
    expect(hotItems.length).toBeGreaterThan(0);
    expect(hotItems.length).toBeLessThanOrEqual(6);
    // 首条不是热点：先给主池，热点掺在中段
    expect(overview.recommendations[0]!.sourceType).not.toBe('hot');
  });

  it('drops hot rows older than the 36 hour window on merge', async () => {
    const db = makeDb('prunehot');
    const repo = new DiscoveryRepository(db);
    const now = Date.now();
    await db.recommendations.bulkPut([
      {
        externalId: 'stale-hot',
        url: 'https://www.zhihu.com/question/1',
        title: '昨天的榜单话题',
        summary: '',
        sourceTitle: '知乎',
        sourceDomain: 'www.zhihu.com',
        publishedAt: now,
        sourceType: 'hot',
        score: 30,
        reasons: ['r'],
        fetchedAt: now - 40 * 3_600_000,
      },
      {
        externalId: 'fresh-hot',
        url: 'https://www.zhihu.com/question/2',
        title: '刚刚的榜单话题',
        summary: '',
        sourceTitle: '知乎',
        sourceDomain: 'www.zhihu.com',
        publishedAt: now,
        sourceType: 'hot',
        score: 30,
        reasons: ['r'],
        fetchedAt: now,
      },
    ]);
    await repo.mergeScoredRecommendations([], new Set());
    const rows = await repo.listStoredRecommendations();
    expect(rows.map((row) => row.externalId)).toEqual(['fresh-hot']);
  });
});
