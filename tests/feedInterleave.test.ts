import { describe, expect, it } from 'vitest';
import { interleaveFeed, resolveHotBudget } from '../analysis/feedInterleave';

interface Item {
  id: string;
  platform?: string;
}

function main(count: number): Item[] {
  return Array.from({ length: count }, (_, i) => ({ id: `main-${i}` }));
}

function hot(count: number, platform = 'zhihu'): Item[] {
  return Array.from({ length: count }, (_, i) => ({ id: `hot-${i}`, platform }));
}

describe('hot interleaving quota', () => {
  it('turns the share into a per-batch budget', () => {
    expect(resolveHotBudget(12, 0.5)).toBe(6);
    expect(resolveHotBudget(12, 0.3)).toBe(4);
    expect(resolveHotBudget(12, 0.15)).toBe(2);
    expect(resolveHotBudget(12, 0.1)).toBe(1);
    expect(resolveHotBudget(12, 0)).toBe(0);
    expect(resolveHotBudget(12, 2)).toBe(12);
  });

  it('caps hot items per batch at the shared budget', () => {
    const result = interleaveFeed(main(24), hot(30), 0.15);
    expect(result).toHaveLength(24 + 4);
    const hotCount = result.filter((item) => item.id.startsWith('hot-')).length;
    expect(hotCount).toBe(4);
  });

  it('keeps hot items out of the leading position in every batch when possible', () => {
    const result = interleaveFeed(main(12), hot(2, 'zhihu'), 0.3);
    expect(result[0]!.id.startsWith('main-')).toBe(true);
    expect(result).toHaveLength(14);
  });

  it('never lets one platform fill a batch', () => {
    // 一批 12 条、热点额度 6 条：单平台上限是额度的一半，所以最多 3 条。
    const result = interleaveFeed(main(12), hot(8, 'zhihu'), 0.5, { platformOf: (item) => item.platform });
    const hotCount = result.filter((item) => item.id.startsWith('hot-')).length;
    expect(hotCount).toBe(3);
  });

  it('mixes platforms when several are available', () => {
    const mixed: Item[] = [
      ...hot(4, 'zhihu'),
      ...hot(4, 'weibo').map((item, i) => ({ ...item, id: `hot-w${i}`, platform: 'weibo' })),
    ];
    // 冷启动 share 0.5 → 一批 6 条热点，两家各 3 条，正好把额度用满。
    const oneBatch = interleaveFeed(main(12), mixed, 0.5, { platformOf: (item) => item.platform });
    const hotItems = oneBatch.filter((item) => item.id.startsWith('hot-'));
    expect(hotItems).toHaveLength(6);
    expect(new Set(hotItems.map((item) => item.platform))).toEqual(new Set(['zhihu', 'weibo']));

    // 池子只有 8 条，掺完即止，不重复也不硬凑。
    const threeBatches = interleaveFeed(main(36), mixed, 0.5, { platformOf: (item) => item.platform });
    const manyHot = threeBatches.filter((item) => item.id.startsWith('hot-'));
    expect(manyHot).toHaveLength(8);
  });

  it('returns the main pool untouched when there is nothing hot to add', () => {
    expect(interleaveFeed(main(5), [], 0.5)).toEqual(main(5));
  });

  it('falls back to hot items only when the main pool is empty', () => {
    const result = interleaveFeed([], hot(20), 0.5);
    expect(result).toHaveLength(12);
  });
});
