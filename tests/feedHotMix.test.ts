import { describe, expect, it } from 'vitest';
import { interleaveFeed, resolveHotBudget } from '../analysis/feedInterleave';
import { composeFeed, type ComposeCandidate } from '../analysis/feedComposition';
import { RANKING_PROFILE } from '../analysis/rankingProfile';

describe('hot topics mixing into the feed', () => {
  it('keeps hot topics present throughout the pool instead of running dry after batch one', () => {
    const now = Date.now();
    const platforms: Array<'douyin' | 'xiaohongshu' | 'zhihu' | 'weibo' | 'bilibili'> = ['douyin', 'xiaohongshu', 'zhihu', 'weibo', 'bilibili'];
    const rows: ComposeCandidate[] = [];
    for (let i = 0; i < 50; i += 1) {
      const p = platforms[i % platforms.length];
      rows.push({
        externalId: `hot-${p}-${i}`,
        sourceType: 'hot' as const,
        sourceTitle: '热点来源',
        sourceDomain: `${p}.example.com`,
        hotPlatform: p,
        score: 70 + (i % 10),
        title: `平台${p}独家话题第${i}号热搜事件`,
        summary: '',
        url: `https://${p}.example.com/h/${i}`,
        reasons: [],
        feedback: undefined,
        publishedAt: now - i * 60_000,
      });
    }
    for (let i = 0; i < 60; i += 1) {
      const d = `rss-${i % 12}.example.com`;
      rows.push({
        externalId: `rss-${i}`,
        sourceType: 'rss' as const,
        sourceTitle: '热点来源',
        sourceDomain: d,
        score: 62,
        title: `独立订阅文章标题编号${i}号内容复盘`,
        summary: '',
        url: `https://${d}/a/${i}`,
        reasons: [],
        feedback: undefined,
        publishedAt: now - i * 60_000,
      });
    }
    const res = composeFeed({
      stored: rows,
      profile: { termWeights: {}, negativeWeights: {}, topicVectors: [], unresolvedQueries: [], preferredDomains: {} },
      knownCanonicalUrls: new Set(),
      blockedTopicKeys: new Set(),
      history: { pageCount: 0, topicCount: 0, dwellMs: 0 },
      poolLimit: 60,
    });
    expect(res.hotShare).toBeGreaterThan(0);
    const firstHalf = res.recommendations.slice(0, 48);
    const hotInFirstHalf = firstHalf.filter((item) => item.sourceType === 'hot');
    expect(hotInFirstHalf.length / firstHalf.length).toBeGreaterThanOrEqual(res.hotShare - 0.1);
  });

  it('allows at least two items from a platform instead of hard-capping every platform to one', () => {
    const main = Array.from({ length: 12 }, (_, i) => ({ id: `m${i}` }));
    const hot = Array.from({ length: 10 }, (_, i) => ({
      id: `h${i}`,
      p: i < 8 ? 'douyin' : 'xiaohongshu',
    }));
    const out = interleaveFeed<{ id: string; p?: string }>(main, hot, 0.45, { platformOf: (item) => item.p, batchSize: 12 });
    expect(out.filter((item) => item.p === 'douyin').length).toBeGreaterThanOrEqual(2);
  });

  it('reflects higher stable share in budget math', () => {
    expect(RANKING_PROFILE.explore.shares.stable).toBeGreaterThanOrEqual(0.4);
    expect(resolveHotBudget(12, 0.4)).toBe(8);
    expect(resolveHotBudget(12, 0.5)).toBe(12);
  });
});
