import { describe, expect, it } from 'vitest';
import { interleaveByCategory } from '../analysis/discoveryScoring';

interface Item {
  id: number;
  category: string;
  score: number;
}

function make(category: string, count: number, startScore = 90): Item[] {
  return Array.from({ length: count }, (_, i) => ({ id: i, category, score: startScore - i }));
}

describe('feed variety: interleave by category', () => {
  it('mixes categories in the first screen instead of letting one flood it', () => {
    const skewed = [...make('ai', 30), ...make('science', 10, 80), ...make('life', 4, 70)];
    const mixed = interleaveByCategory(skewed, (item) => item.category);

    expect(mixed).toHaveLength(skewed.length);
    const first12 = mixed.slice(0, 12).map((item) => item.category);
    expect(new Set(first12).size).toBe(3);
    expect(first12.filter((c) => c === 'ai').length).toBeLessThanOrEqual(4);
    expect(first12.filter((c) => c === 'science').length).toBe(4);
  });

  it('keeps the highest ranked item on top and preserves order inside a category', () => {
    const skewed = [...make('ai', 6), ...make('science', 6, 60)];
    const mixed = interleaveByCategory(skewed, (item) => item.category);

    expect(mixed[0]).toEqual(skewed[0]);
    expect(mixed.filter((i) => i.category === 'science').map((i) => i.id)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('leaves a single-category feed untouched and never drops items', () => {
    const single = make('ai', 8);
    expect(interleaveByCategory(single, (item) => item.category)).toEqual(single);

    const tiny = make('ai', 2);
    expect(interleaveByCategory(tiny, (item) => item.category)).toEqual(tiny);
  });
});
