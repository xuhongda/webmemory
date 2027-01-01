import { describe, expect, it } from 'vitest';
import { buildInterestProfile } from '../analysis/interestProfile';
import { makeExternalId, rerankStoredCandidates, scoreCandidates, selectDiverseRecommendations } from '../analysis/discoveryScoring';
import { buildTermVector } from '../analysis/textFeatures';
import { coverage, diversityScore, ndcgAtK, precisionAtK, repetitionRate } from '../analysis/rankingMetrics';
import type { RecommendationRecord, TopicBundle } from '../types';

function makeTopicBundle(key: string, heatScore: number, inputs: { uniqueUrlCount: number; totalDwellMs: number }): TopicBundle {
  const now = Date.now();
  return {
    topic: {
      id: 1,
      key,
      title: key,
      keywords: ['向量', '检索'],
      centroid: { 向量: 0.6, 检索: 0.4 },
      status: 'active',
      goalNote: '',
      firstActiveAt: now - 86_400_000,
      lastActiveAt: now,
      pageCount: inputs.uniqueUrlCount,
      uniqueUrlCount: inputs.uniqueUrlCount,
      totalDwellMs: inputs.totalDwellMs,
      unresolvedSearches: 0,
      heatScore,
      topQueries: [],
      createdAt: now - 86_400_000,
      updatedAt: now,
    },
    pages: [],
  };
}

describe('interest signal quality: confidence weighting and favorites', () => {
  it('down-weights low-confidence topics so single-page topics yield to well-evidenced topics', () => {
    const strong = makeTopicBundle('t_strong', 60, { uniqueUrlCount: 4, totalDwellMs: 900_000 });
    const weak = makeTopicBundle('t_weak', 60, { uniqueUrlCount: 1, totalDwellMs: 1_000 });
    const profile = buildInterestProfile([strong, weak]);
    const strongVec = profile.topicVectors.find((topic) => topic.key === 't_strong')!;
    const weakVec = profile.topicVectors.find((topic) => topic.key === 't_weak')!;
    const unweighted = 0.6 + Math.log2(1 + 60 / 20);
    expect(strongVec.weight).toBeGreaterThan(weakVec.weight);
    expect(weakVec.weight).toBeLessThan(unweighted);
    expect(strongVec.weight / weakVec.weight).toBeCloseTo(
      (0.35 + 0.65 * strongVec.confidence!) / (0.35 + 0.65 * weakVec.confidence!),
      5,
    );
  });

  it('feeds saved favorites into profile terms and domain affinity', () => {
    const now = Date.now();
    const profile = buildInterestProfile([], {}, {
      favorites: [{ title: '向量数据库检索优化', summary: '索引压缩与召回率实测', sourceDomain: 'vector.example.com' }],
    });
    expect(Object.keys(profile.termWeights).length).toBeGreaterThan(0);
    expect(profile.preferredDomains['vector.example.com']).toBeCloseTo(0.5);
    expect(Object.keys(profile.negativeWeights)).toHaveLength(0);

    const scored = scoreCandidates(
      [{
        externalId: makeExternalId('https://blog.example.com/fav-related'),
        url: 'https://blog.example.com/fav-related',
        title: '向量数据库检索优化新方法',
        summary: '向量索引压缩与召回率实践',
        sourceTitle: '技术博客',
        sourceDomain: 'blog.example.com',
        publishedAt: now - 3_600_000,
        sourceType: 'rss',
      }],
      profile,
      new Set(),
      now,
    );
    expect(scored.map((item) => item.url)).toContain('https://blog.example.com/fav-related');
  });
});

describe('rerank title dedupe', () => {
  it('drops near-duplicate stored titles without letting downvoted rows claim the slot', () => {
    const now = Date.now();
    const makeStored = (
      externalId: string,
      url: string,
      title: string,
      score: number,
      feedback?: 'up' | 'down',
    ): RecommendationRecord => ({
      externalId,
      url,
      title,
      summary: '摘要',
      sourceTitle: 'B',
      sourceDomain: new URL(url).hostname,
      publishedAt: now - 3_600_000,
      sourceType: 'rss',
      score,
      reasons: ['与你相关'],
      fetchedAt: now,
      ...(feedback ? { feedback } : {}),
    });
    const stored = [
      makeStored('keep', 'https://a.example.com/1', '向量数据库索引优化实践', 90),
      makeStored('dup', 'https://b.example.com/copy', '向量数据库索引优化实践！', 85),
      makeStored('down-dup', 'https://c.example.com/copy2', '向量数据库索引优化实践！', 95, 'down'),
    ];
    const result = rerankStoredCandidates(stored, buildInterestProfile([]), new Set(), now);
    expect(result.map((item) => item.externalId)).toEqual(['down-dup', 'keep']);
  });
});

describe('offline ranking evaluation metrics', () => {
  it('computes precision@K and NDCG@K against labeled relevance', () => {
    const ranked = ['rel-a', 'irr-b', 'rel-c', 'irr-d'];
    const relevant = new Set(['rel-a', 'rel-c']);
    expect(precisionAtK(ranked, relevant, 2)).toBe(0.5);
    expect(precisionAtK(ranked, relevant, 4)).toBe(0.5);
    const ideal = 1 + 1 / Math.log2(3);
    expect(ndcgAtK(ranked, relevant, 3)).toBeCloseTo((1 + 1 / Math.log2(4)) / ideal, 6);
    expect(ndcgAtK(ranked, relevant, 2)).toBeCloseTo(1 / ideal, 6);
    expect(ndcgAtK([], relevant, 3)).toBe(0);
  });

  it('computes coverage, diversity and repetition rate', () => {
    expect(
      coverage(
        [{ sourceDomain: 'a.com' }, { sourceDomain: 'b.com' }],
        [{ sourceDomain: 'a.com' }, { sourceDomain: 'b.com' }, { sourceDomain: 'c.com' }],
      ),
    ).toBeCloseTo(2 / 3);
    expect(coverage([], [])).toBe(0);
    expect(diversityScore([{ x: 1 }, { x: 1 }])).toBe(0);
    expect(diversityScore([{ x: 1 }, { y: 1 }])).toBeCloseTo(1);
    expect(diversityScore([{ x: 1 }])).toBe(0);
    expect(repetitionRate(['https://a.com/1', 'https://b.com/2'], new Set(['https://b.com/2']), 2)).toBe(0.5);
    expect(repetitionRate([], new Set(['https://b.com/2']), 2)).toBe(0);
  });

  it('evaluates the discovery pipeline end-to-end on a labeled candidate pool', () => {
    const now = Date.now();
    const profile = buildInterestProfile([], {}, { customInterests: ['向量数据库 检索'] });
    const base = {
      sourceType: 'rss' as const,
      publishedAt: now - 2 * 86_400_000,
    };
    const candidates = [
      {
        ...base,
        externalId: makeExternalId('https://d1.example.com/vector-search'),
        url: 'https://d1.example.com/vector-search',
        title: '向量数据库检索性能优化实践',
        summary: '向量索引与召回率调优',
        sourceTitle: 'D1',
        sourceDomain: 'd1.example.com',
      },
      {
        ...base,
        externalId: makeExternalId('https://d2.example.com/vector-index'),
        url: 'https://d2.example.com/vector-index',
        title: '向量检索索引压缩新方法',
        summary: '数据库检索效率提升',
        sourceTitle: 'D2',
        sourceDomain: 'd2.example.com',
      },
      {
        ...base,
        externalId: makeExternalId('https://d3.example.com/vector-bench'),
        url: 'https://d3.example.com/vector-bench',
        title: '开源向量数据库召回率对比评测',
        summary: '数据库检索基准测试',
        sourceTitle: 'D3',
        sourceDomain: 'd3.example.com',
      },
      {
        ...base,
        externalId: makeExternalId('https://d4.example.com/vector-search-copy'),
        url: 'https://d4.example.com/vector-search-copy',
        title: '向量数据库检索性能优化实践！',
        summary: '转载版本',
        sourceTitle: 'D4',
        sourceDomain: 'd4.example.com',
      },
      {
        ...base,
        externalId: makeExternalId('https://cooking.example.com/bbq'),
        url: 'https://cooking.example.com/bbq',
        title: '周末露营烧烤食材清单',
        summary: '户外烧烤攻略与腌制方法',
        sourceTitle: 'C',
        sourceDomain: 'cooking.example.com',
      },
      {
        ...base,
        externalId: makeExternalId('https://gossip.example.com/star'),
        url: 'https://gossip.example.com/star',
        title: '明星八卦娱乐新闻合集',
        summary: '娱乐圈热点追踪',
        sourceTitle: 'G',
        sourceDomain: 'gossip.example.com',
      },
      {
        ...base,
        externalId: makeExternalId('https://finance.example.com/stock'),
        url: 'https://finance.example.com/stock',
        title: '股市基金定投策略分析',
        summary: '个人理财入门指南',
        sourceTitle: 'F',
        sourceDomain: 'finance.example.com',
      },
    ];

    const scored = scoreCandidates(candidates, profile, new Set(), now);
    const selected = selectDiverseRecommendations(scored, 5);
    const rankedIds = selected.map((item) => item.url);
    const relevant = new Set([
      'https://d1.example.com/vector-search',
      'https://d2.example.com/vector-index',
      'https://d3.example.com/vector-bench',
    ]);

    expect(precisionAtK(rankedIds, relevant, 3)).toBeGreaterThanOrEqual(2 / 3);
    expect(ndcgAtK(rankedIds, relevant, 3)).toBeGreaterThanOrEqual(0.8);
    expect(repetitionRate(rankedIds, new Set(), 3)).toBe(0);
    const diversity = diversityScore(
      selected.map((item) => buildTermVector({ title: item.title, domain: item.sourceDomain })),
    );
    expect(diversity).toBeGreaterThan(0);
    expect(coverage(selected, candidates)).toBeGreaterThanOrEqual(0.4);
  });
});
