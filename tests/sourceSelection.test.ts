import { describe, expect, it } from 'vitest';
import { selectSeedSources } from '../analysis/sourceSelection';
import { DEFAULT_DISCOVERY_SOURCES } from '../services/discoverConfig';
import type { InterestProfile } from '../analysis/interestProfile';

function profileOf(titles: string[], terms: Record<string, number> = {}): InterestProfile {
  return {
    termWeights: terms,
    negativeWeights: {},
    topicVectors: titles.map((title, index) => ({
      key: `t${index}`,
      title,
      weight: 1 - index * 0.1,
      vector: {},
    })),
    unresolvedQueries: [],
    preferredDomains: {},
  };
}

describe('seed source selection: driven by the user profile', () => {
  it('puts the source matching the user concern first', () => {
    const profile = profileOf(['备课 · 压强', '浮力 · 压强'], { 备课: 0.9, 浮力: 0.8, 压强: 0.7 });
    const picked = selectSeedSources(profile, DEFAULT_DISCOVERY_SOURCES);

    expect(picked[0]?.title).toBe('芥末堆（教育）');
    expect(new Set(picked.map((s) => s.url)).size).toBe(picked.length);
  });

  it('spreads the first batch across different subjects instead of one subject flooding it', () => {
    const profile = profileOf(['多 Agent 协作'], { agent: 0.9, 向量数据库: 0.6 });
    const picked = selectSeedSources(profile, DEFAULT_DISCOVERY_SOURCES, 4);
    const families = picked.map((s) => s.tags[0]);

    expect(picked).toHaveLength(4);
    expect(new Set(families).size).toBe(4);
  });

  it('still returns a balanced mix before the user has any profile, and respects the limit', () => {
    const picked = selectSeedSources(null, DEFAULT_DISCOVERY_SOURCES, 3);

    expect(picked).toHaveLength(3);
    expect(new Set(picked.map((s) => s.tags[0])).size).toBe(3);
    expect(selectSeedSources(null, [], 3)).toEqual([]);
  });
});
