import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { DiscoveryService } from '../services/discoveryService';
import { extractSearchQuery, isSearchEngineUrl } from '../analysis/canonical';
import { analyzeHistory } from '../analysis/clustering';
import type { HistoryRecord } from '../types';

const dbs: WebMemoryDatabase[] = [];
function makeDb(name: string) {
  const db = new WebMemoryDatabase(`${name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  dbs.push(db);
  return db;
}

afterEach(async () => {
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

function record(url: string, title: string, at: number, overrides: Partial<HistoryRecord> = {}): HistoryRecord {
  return {
    url,
    title,
    domain: new URL(url).hostname,
    firstVisitTime: at,
    lastVisitTime: at,
    visitCount: 1,
    totalDwellMs: 6_000,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

describe('in-platform search is recognised as a query, not as content', () => {
  it('reads keywords written in the path (douyin) and in query params (others)', () => {
    // 抖音把关键词编进路径段，参数里什么都没有
    expect(extractSearchQuery(`https://www.douyin.com/search/${encodeURIComponent('减脂餐 一周食谱')}`)).toBe('减脂餐 一周食谱');
    expect(extractSearchQuery(`https://www.douyin.com/search/${encodeURIComponent('猫')}?type=general`)).toBe('猫');
    // 其余平台走 query 参数
    expect(extractSearchQuery('https://www.xiaohongshu.com/search_result?keyword=%E6%97%A9%E9%A4%90&source=web_search_result_notes')).toBe('早餐');
    expect(extractSearchQuery('https://search.bilibili.com/all?keyword=%E7%9F%A9%E9%98%B5')).toBe('矩阵');
    expect(extractSearchQuery('https://www.zhihu.com/search?q=%E5%90%91%E9%87%8F%E6%95%B0%E6%8D%AE%E5%BA%93')).toBe('向量数据库');
    expect(extractSearchQuery('https://s.weibo.com/weibo?q=%E5%87%8F%E8%82%A5')).toBe('减肥');
    // 通用搜索引擎行为不变
    expect(extractSearchQuery('https://www.baidu.com/s?wd=%E7%83%AD%E6%90%9C')).toBe('热搜');
    // 平台首页、内容页、个人主页都不是搜索
    expect(extractSearchQuery('https://www.douyin.com/')).toBeNull();
    expect(extractSearchQuery('https://www.douyin.com/video/7312345678901234567')).toBeNull();
    expect(extractSearchQuery('https://www.xiaohongshu.com/explore/65f0a1b2c3d4e5f6a7b8c9d0')).toBeNull();
    expect(extractSearchQuery('https://www.zhihu.com/question/12345')).toBeNull();
    expect(extractSearchQuery('https://www.bilibili.com/video/BV1xx411c7mD')).toBeNull();
  });

  it('counts in-platform searches as query intent for the profile', () => {
    const base = Date.now() - 3_600_000;
    const analysis = analyzeHistory(
      [
        record(`https://www.douyin.com/search/${encodeURIComponent('减脂餐')}`, '抖音搜索', base),
        record(`https://www.douyin.com/search/${encodeURIComponent('减脂餐')}`, '抖音搜索', base + 60_000),
        record('https://www.douyin.com/video/7312345678901234567', '减脂餐 一周食谱合集', base + 120_000),
        record('https://www.xiaohongshu.com/search_result?keyword=%E6%97%A9%E9%A4%90', '小红书搜索', base + 180_000),
      ],
      base + 600_000,
    );
    expect(analysis.topSearchQueries).toContain('减脂餐');
    expect(analysis.topSearchQueries).toContain('早餐');
    // 搜索事件能归因到紧随其后的那篇内容：这才是「他搜完之后真看了什么」
    const videoPage = analysis.topics.flatMap((topic) => topic.pages).find((page) => page.url.includes('/video/'));
    expect(videoPage).toBeDefined();
    expect(videoPage!.searchQueries).toContain('减脂餐');
  });
});

describe('hot topic links survive the search-page filter', () => {
  it('keeps douyin topic rows whose url is a site search', async () => {
    const db = makeDb('hottopic');
    const now = Date.now();
    await db.recommendations.bulkPut([
      {
        externalId: 'hot-douyin-1',
        url: `https://www.douyin.com/search/${encodeURIComponent('交换新年旅行愿望清单')}`,
        title: '交换新年旅行愿望清单',
        summary: '',
        sourceTitle: '抖音',
        sourceDomain: 'www.douyin.com',
        publishedAt: now,
        sourceType: 'hot' as const,
        score: 40,
        reasons: ['抖音上正在被讨论的话题，点开后在站内自己挑'],
        fetchedAt: now,
        hotPlatform: 'douyin' as const,
        hotRank: 9,
        family: '旅行与户外',
      },
      {
        // 普通来源指向搜索页时仍要被扣掉：搜索页不是内容
        externalId: 'rss-search-page',
        url: 'https://www.baidu.com/s?wd=%E5%87%8F%E8%82%A5',
        title: '百度搜索：减肥',
        summary: '',
        sourceTitle: '百度',
        sourceDomain: 'www.baidu.com',
        publishedAt: now,
        sourceType: 'rss' as const,
        score: 30,
        reasons: ['r'],
        fetchedAt: now,
      },
    ]);

    const overview = await new DiscoveryService(db).getOverview();
    const ids = overview.recommendations.map((item) => item.externalId);
    expect(ids).toContain('hot-douyin-1');
    expect(ids).not.toContain('rss-search-page');
  });
});
