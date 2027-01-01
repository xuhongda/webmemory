import { describe, expect, it } from 'vitest';
import { resolvePerDomainCap, selectDiverseRecommendations, type ScoredCandidate } from '../analysis/discoveryScoring';

function candidate(id: number, domain: string, score = 70): ScoredCandidate {
  return {
    url: `https://${domain}/post-${id}`,
    title: `第 ${id} 篇：向量检索与索引压缩`,
    summary: `第 ${id} 篇摘要，讨论召回率、索引与数据库调优。`,
    sourceTitle: domain,
    sourceDomain: domain,
    sourceType: 'rss',
    externalId: `ext-${domain}-${id}`,
    publishedAt: 1_700_000_000_000,
    discoveredAt: 1_700_000_000_000,
    reasons: [],
    score,
  } as unknown as ScoredCandidate;
}

describe('feed depth: per-domain cap', () => {
  it('defaults to 3 items per domain (previous behaviour preserved)', () => {
    const items = [candidate(1, 'a.com'), candidate(2, 'a.com'), candidate(3, 'a.com'), candidate(4, 'a.com'), candidate(5, 'a.com'), candidate(6, 'b.com')];
    const selected = selectDiverseRecommendations(items, 20, 0.78);
    expect(selected).toHaveLength(4);
    expect(selected.filter((item) => item.sourceDomain === 'a.com')).toHaveLength(3);
  });

  it('widens the pool when a higher per-domain cap is requested', () => {
    const items = [candidate(1, 'a.com'), candidate(2, 'a.com'), candidate(3, 'a.com'), candidate(4, 'a.com'), candidate(5, 'a.com'), candidate(6, 'b.com')];
    const selected = selectDiverseRecommendations(items, 20, 0.78, 4);
    expect(selected).toHaveLength(5);
    expect(selected.filter((item) => item.sourceDomain === 'a.com')).toHaveLength(4);
  });

  it('still respects the overall limit across several domains', () => {
    const items = [
      ...Array.from({ length: 4 }, (_, i) => candidate(i + 1, 'a.com')),
      ...Array.from({ length: 4 }, (_, i) => candidate(i + 10, 'b.com')),
      ...Array.from({ length: 4 }, (_, i) => candidate(i + 20, 'c.com')),
    ];
    expect(selectDiverseRecommendations(items, 60, 0.78, 4)).toHaveLength(12);
    expect(selectDiverseRecommendations(items, 8, 0.78, 4)).toHaveLength(8);
  });
});

describe('feed depth: per-domain cap follows available source count', () => {
  it('gives 3 sources a deep quota (12 each) so the feed is not cut at 3x3', () => {
    expect(resolvePerDomainCap(3, 60)).toBe(12);
  });

  it('tightens as more sources are available', () => {
    expect(resolvePerDomainCap(6, 60)).toBe(10);
    expect(resolvePerDomainCap(10, 60)).toBe(6);
    expect(resolvePerDomainCap(15, 60)).toBe(4);
  });

  it('never lets one lone domain fill the whole feed', () => {
    expect(resolvePerDomainCap(1, 60)).toBe(12);
  });

  it('falls back to the base cap when the count is unknown', () => {
    expect(resolvePerDomainCap(0, 60)).toBe(4);
    expect(resolvePerDomainCap(Number.NaN, 60)).toBe(4);
  });
});
