import { describe, expect, it } from 'vitest';
import { buildMixedFeed } from '../utils/mixedFeed';

function item(id: number) {
  return { externalId: `e${id}` };
}

const platforms = [{ id: 'xiaohongshu' }, { id: 'douyin' }, { id: 'bilibili' }, { id: 'zhihu' }];

type Entry = { key: string; item?: { externalId: string }; platform?: { id: string } };

function platformPositions(entries: Entry[]): number[] {
  return entries.map((entry, index) => (entry.platform ? index : -1)).filter((index) => index >= 0);
}

function contentBefore(entries: Entry[], position: number): number {
  return entries.slice(0, position).filter((entry) => entry.item).length;
}

describe('mixed feed: platform explore cards', () => {
  it('puts the first explore card after 4 content items, not at the very bottom', () => {
    const entries: Entry[] = buildMixedFeed(Array.from({ length: 12 }, (_, i) => item(i + 1)), platforms);
    const positions = platformPositions(entries);
    expect(positions).toHaveLength(3);
    expect(contentBefore(entries, positions[0] ?? 0)).toBe(4);
    expect(entries[positions[0] ?? 0]?.platform?.id).toBe('xiaohongshu');
    // 每张探索卡之间隔着 4 条内容，均匀分布而不是堆在末尾
    expect(contentBefore(entries, positions[1] ?? 0)).toBe(8);
    expect(contentBefore(entries, positions[2] ?? 0)).toBe(12);
  });

  it('does not pile the unused platforms at the end while the feed still has more', () => {
    const entries: Entry[] = buildMixedFeed(Array.from({ length: 12 }, (_, i) => item(i + 1)), platforms, {
      exhausted: false,
    });
    const positions = platformPositions(entries);
    expect(positions).toHaveLength(3);
    // 没有连续两张探索卡贴在一起
    expect(positions.every((position, index) => index === 0 || position - (positions[index - 1] ?? 0) > 1)).toBe(true);
  });

  it('keeps earlier card positions stable when more items are loaded', () => {
    const first: Entry[] = buildMixedFeed(Array.from({ length: 12 }, (_, i) => item(i + 1)), platforms);
    const second: Entry[] = buildMixedFeed(Array.from({ length: 24 }, (_, i) => item(i + 1)), platforms);
    expect(second.slice(0, first.length).map((entry) => entry.key)).toEqual(first.map((entry) => entry.key));
    expect(platformPositions(second)).toHaveLength(4);
    expect(second[platformPositions(second)[3] ?? 0]?.platform?.id).toBe('zhihu');
  });

  it('appends leftover platforms only once the feed is exhausted', () => {
    const short = Array.from({ length: 8 }, (_, i) => item(i + 1));
    const open: Entry[] = buildMixedFeed(short, platforms, { exhausted: false });
    const ended: Entry[] = buildMixedFeed(short, platforms, { exhausted: true });
    expect(platformPositions(open)).toHaveLength(2);
    expect(platformPositions(ended)).toHaveLength(4);
    expect(ended.at(-1)?.platform?.id).toBe('zhihu');
  });

  it('never repeats a platform and stays flat when there are none', () => {
    const entries: Entry[] = buildMixedFeed(Array.from({ length: 40 }, (_, i) => item(i + 1)), platforms);
    const ids = entries.filter((entry) => entry.platform).map((entry) => entry.platform?.id);
    expect(ids).toEqual(['xiaohongshu', 'douyin', 'bilibili', 'zhihu']);
    expect(buildMixedFeed([item(1)], [])).toHaveLength(1);
    expect(buildMixedFeed([], platforms, { exhausted: true })).toHaveLength(0);
  });
});
