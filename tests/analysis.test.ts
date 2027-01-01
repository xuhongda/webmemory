import { describe, expect, it } from 'vitest';
import { canonicalizeUrl, extractSearchQuery, isSearchEngineUrl } from '../analysis/canonical';
import { buildTermVector, cleanTitleForAnalysis, cosineSimilarity, tokenize } from '../analysis/textFeatures';
import { analyzeHistory } from '../analysis/clustering';
import { buildActivityBrief } from '../analysis/activityBrief';
import { buildRecommendations } from '../analysis/recommendations';
import { buildDigestSummary } from '../analysis/digest';
import type { DigestMetrics, HistoryRecord } from '../types';

const NOW = Date.now();
const HOUR = 3_600_000;
const DAY = 86_400_000;

function rec(partial: Partial<HistoryRecord> & { url: string; title: string }): HistoryRecord {
  return {
    domain: new URL(partial.url).hostname,
    firstVisitTime: NOW - 2 * HOUR,
    lastVisitTime: NOW - HOUR,
    visitCount: 1,
    createdAt: NOW - HOUR,
    updatedAt: NOW - HOUR,
    ...partial,
  };
}

describe('URL canonicalization and search query extraction', () => {
  it('strips tracking params and sorts remaining params while keeping functional params', () => {
    const a = canonicalizeUrl('https://Example.com/docs/page/?utm_source=newsletter&utm_medium=email&b=2&a=1&fbclid=xyz#section-2');
    expect(a).toBe('https://example.com/docs/page?a=1&b=2');
  });

  it('preserves SPA hash routes starting with #/', () => {
    const url = 'https://example.com/app/#/settings/profile?utm_campaign=spring';
    expect(canonicalizeUrl(url)).toBe('https://example.com/app/#/settings/profile');
  });

  it('extracts queries from major search engines only', () => {
    expect(extractSearchQuery('https://www.google.com/search?q=vector+database&oq=vector')).toBe('vector database');
    expect(extractSearchQuery('https://www.bing.com/search?q=%E5%90%91%E9%87%8F%E6%95%B0%E6%8D%AE%E5%BA%93')).toBe('向量数据库');
    expect(extractSearchQuery('https://www.baidu.com/s?wd=local+first&rsv_spt=1')).toBe('local first');
    expect(extractSearchQuery('https://duckduckgo.com/?q=sqlite+fts5')).toBe('sqlite fts5');
    expect(extractSearchQuery('https://example.com/search?q=not-a-search-engine')).toBeNull();
    expect(isSearchEngineUrl('https://www.google.com/search?q=abc')).toBe(true);
  });
});

describe('text features', () => {
  it('cleans boilerplate site suffixes and tokenizes Chinese terms', () => {
    expect(cleanTitleForAnalysis('Milvus 向量检索性能调优 - 知乎')).toBe('Milvus 向量检索性能调优');
    const tokens = tokenize('本地向量数据库检索与 SQLite 索引优化');
    expect(tokens.length).toBeGreaterThan(2);
    expect(tokens).not.toContain('的');
  });

  it('computes higher cosine similarity for related technical titles than unrelated ones', () => {
    const a = buildTermVector({ title: 'Milvus 向量数据库索引原理与性能调优', domain: 'milvus.io' });
    const b = buildTermVector({ title: '向量检索 HNSW 索引参数调优指南', domain: 'blog.csdn.net' });
    const c = buildTermVector({ title: '周末家常红烧肉菜谱与烤箱温度', domain: 'cooking.example.com' });
    expect(cosineSimilarity(a, b)).toBeGreaterThan(cosineSimilarity(a, c) + 0.1);
  });
});

describe('topic clustering, value scoring and recommendations', () => {
  const baseRecords: HistoryRecord[] = [
    rec({ url: 'https://www.google.com/search?q=%E5%90%91%E9%87%8F%E6%95%B0%E6%8D%AE%E5%BA%93%E9%80%89%E5%9E%8B', title: '向量数据库选型 - Google 搜索', firstVisitTime: NOW - 5 * HOUR, lastVisitTime: NOW - 5 * HOUR }),
    rec({ url: 'https://milvus.io/docs/index.md?utm_source=google', title: 'Milvus 向量索引类型与选型指南', domain: 'milvus.io', firstVisitTime: NOW - 4.9 * HOUR, lastVisitTime: NOW - 4.5 * HOUR, visitCount: 4, totalDwellMs: 360_000 }),
    rec({ url: 'https://qdrant.tech/documentation/concepts/indexing/', title: 'Qdrant 向量数据库索引与过滤文档', domain: 'qdrant.tech', firstVisitTime: NOW - 4.4 * HOUR, lastVisitTime: NOW - 4 * HOUR, visitCount: 2, totalDwellMs: 240_000 }),
    rec({ url: 'https://www.google.com/search?q=%E5%90%91%E9%87%8F%E6%95%B0%E6%8D%AE%E5%BA%93%E9%80%89%E5%9E%8B', title: '向量数据库选型 - Google 搜索', firstVisitTime: NOW - 3 * HOUR, lastVisitTime: NOW - 3 * HOUR, visitCount: 2 }),
    rec({ url: 'https://zilliz.com/blog/vector-database-selection', title: '向量数据库选型对比：Milvus 与 Qdrant', domain: 'zilliz.com', firstVisitTime: NOW - 2.5 * HOUR, lastVisitTime: NOW - 2 * HOUR, visitCount: 2, totalDwellMs: 180_000 }),
    rec({ url: 'https://www.google.com/search?q=%E5%90%91%E9%87%8F%E6%95%B0%E6%8D%AE%E5%BA%93%E9%80%89%E5%9E%8B', title: '向量数据库选型 - Google 搜索', firstVisitTime: NOW - 1.5 * HOUR, lastVisitTime: NOW - 1.5 * HOUR, visitCount: 1 }),
    rec({ url: 'https://kitchen.example.com/recipe/red-pork', title: '红烧肉家常做法与火候秘诀', domain: 'kitchen.example.com', firstVisitTime: NOW - 20 * DAY, lastVisitTime: NOW - 20 * DAY, visitCount: 1, totalDwellMs: 2_000 }),
    rec({ url: 'https://postgres.example.com/fts-guide', title: 'PostgreSQL 全文检索 GIN 索引深入解析', domain: 'postgres.example.com', firstVisitTime: NOW - 5 * DAY, lastVisitTime: NOW - 5 * DAY, visitCount: 3, totalDwellMs: 420_000 }),
    rec({ url: 'https://vuejs.org/guide/introduction.html?utm_campaign=spring', title: 'Vue 组合式 API 响应式原理介绍', domain: 'vuejs.org', firstVisitTime: NOW - 6 * DAY, lastVisitTime: NOW - 6 * DAY, visitCount: 3, totalDwellMs: 300_000 }),
    rec({ url: 'https://vuejs.org/guide/introduction.html?utm_source=twitter', title: 'Vue 组合式 API 响应式原理介绍', domain: 'vuejs.org', firstVisitTime: NOW - 6 * DAY, lastVisitTime: NOW - 6 * DAY, visitCount: 2, totalDwellMs: 120_000 }),
  ];

  it('clusters related pages together, excludes search-only topics and dedupes tracking URLs', () => {
    const result = analyzeHistory(baseRecords, NOW);
    expect(result.rawRecordCount).toBe(baseRecords.length);
    // vuejs URL with different utm collapses to 1 canonical page.
    const allPages = result.topics.flatMap((t) => t.pages.filter((p) => !p.isSearchPage));
    const vuePages = allPages.filter((p) => p.canonicalUrl === 'https://vuejs.org/guide/introduction.html');
    expect(vuePages.length).toBe(1);
    expect(vuePages[0]?.visitCount).toBe(5);

    const milvusTopic = result.topics.find((t) => t.pages.some((p) => p.canonicalUrl.includes('milvus.io')));
    expect(milvusTopic).toBeDefined();
    expect(milvusTopic!.pages.some((p) => p.canonicalUrl.includes('qdrant.tech'))).toBe(true);
    expect(milvusTopic!.pages.some((p) => p.canonicalUrl.includes('kitchen.example'))).toBe(false);
    expect(result.topics.every((t) => t.pages.some((p) => !p.isSearchPage))).toBe(true);
  });

  it('produces explainable recommendations and honest digest text', () => {
    const result = analyzeHistory(baseRecords, NOW);
    const cards = buildRecommendations({
      topics: result.topics,
      rawRecordCount: result.rawRecordCount,
      canonicalPageCount: result.canonicalPageCount,
      nonSearchCanonicalCount: result.nonSearchCanonicalCount,
      now: NOW,
    });
    const types = new Set(cards.map((c) => c.type));
    expect(types.has('resume')).toBe(true);
    expect(types.has('unresolved')).toBe(true);
    expect(types.has('review')).toBe(true);
    expect(types.has('noise')).toBe(true);
    for (const card of cards) {
      expect(card.reason.length).toBeGreaterThan(10);
      expect(card.reason).toContain('依据');
    }

    const metrics: DigestMetrics = {
      periodKey: '2026-12-31',
      rangeDays: 180,
      rawRecordCount: result.rawRecordCount,
      canonicalPageCount: result.canonicalPageCount,
      topicCount: result.topics.length,
      reductionRatio: 1 - result.canonicalPageCount / result.rawRecordCount,
      totalDwellMs: result.totalDwellMs,
      todayDwellMs: result.todayDwellMs,
      unresolvedTopicCount: result.topics.filter((t) => t.unresolvedSearches > 0).length,
      topKeywords: result.topKeywords,
      topSearchQueries: result.topSearchQueries,
      topDomains: result.topDomains,
    };
    const summary = buildDigestSummary({ metrics, topics: result.topics, cards });
    expect(summary).toContain('未读取网页正文');
    expect(summary).toContain('线索复盘');
  });

  it('respects downvoted URLs and dismissed topics in recommendations', () => {
    const result = analyzeHistory(baseRecords, NOW);
    const firstTopic = result.topics[0]!;
    const firstUrl = firstTopic.pages.find((p) => !p.isSearchPage)!.url;
    const cards = buildRecommendations({
      topics: result.topics,
      dismissedTopicKeys: new Set([firstTopic.key]),
      feedbackByUrl: new Map([[firstUrl, 'down']]),
      rawRecordCount: result.rawRecordCount,
      canonicalPageCount: result.canonicalPageCount,
      nonSearchCanonicalCount: result.nonSearchCanonicalCount,
      now: NOW,
    });
    expect(cards.some((c) => c.topicKey === firstTopic.key)).toBe(false);
    expect(cards.every((c) => c.urls.every((u) => u.url !== firstUrl))).toBe(true);
  });
});

describe('daily dwell attribution', () => {
  const now = new Date(2026, 0, 1, 12, 0).getTime();
  const todayKey = '2026-01-01';
  const yesterday = now - DAY;

  it('counts dwell accrued today on a page whose last navigation was yesterday', () => {
    const records = [
      rec({
        url: 'https://example.com/old-tab',
        title: 'Long article',
        firstVisitTime: yesterday,
        lastVisitTime: yesterday,
        totalDwellMs: 3_600_000,
        dailyDwellMs: { [todayKey]: 60_000 },
      }),
    ];

    const result = analyzeHistory(records, now);
    expect(result.todayDwellMs).toBe(60_000);
    expect(result.todayDwellSource).toBe('daily');

    const brief = buildActivityBrief(records, [], now);
    expect(brief.todayPageCount).toBe(1);
    expect(brief.todayDwellMs).toBe(60_000);
    expect(brief.todayDwellSource).toBe('daily');
  });

  it('marks legacy cumulative dwell as approximate and combines exact daily values', () => {
    const legacy = rec({
      url: 'https://example.com/legacy',
      title: 'Legacy article',
      firstVisitTime: now - 2 * HOUR,
      lastVisitTime: now - HOUR,
      totalDwellMs: 12_000,
    });
    const exact = rec({
      url: 'https://example.com/exact',
      title: 'Exact article',
      firstVisitTime: yesterday,
      lastVisitTime: yesterday,
      dailyDwellMs: { [todayKey]: 30_000 },
    });

    const legacyOnly = analyzeHistory([legacy], now);
    expect(legacyOnly.todayDwellMs).toBe(12_000);
    expect(legacyOnly.todayDwellSource).toBe('legacy');

    const mixed = analyzeHistory([legacy, exact], now);
    expect(mixed.todayDwellMs).toBe(42_000);
    expect(mixed.todayDwellSource).toBe('mixed');
  });

  it('does not infer today dwell from old total when the page was not visited today', () => {
    const records = [
      rec({
        url: 'https://example.com/old',
        title: 'Old article',
        firstVisitTime: yesterday - DAY,
        lastVisitTime: yesterday,
        totalDwellMs: 12_000,
      }),
    ];

    const result = analyzeHistory(records, now);
    expect(result.todayDwellMs).toBe(0);
    expect(result.todayDwellSource).toBe('none');
  });
});
