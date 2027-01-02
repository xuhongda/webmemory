import { describe, expect, it } from 'vitest';
import { computeProfileConfidence, resolveHotShare } from '../analysis/profileConfidence';
import type { InterestProfile } from '../analysis/interestProfile';

function profile(terms: number, topics = 0): InterestProfile {
  const termWeights: Record<string, number> = {};
  for (let i = 0; i < terms; i += 1) termWeights[`t${i}`] = 1;
  return {
    termWeights,
    negativeWeights: {},
    topicVectors: Array.from({ length: topics }, (_, i) => ({
      key: `k${i}`,
      title: `主题 ${i}`,
      weight: 1,
      vector: { a: 1 },
    })),
    unresolvedQueries: [],
    preferredDomains: {},
  };
}

describe('profile confidence → hot share', () => {
  it('treats an empty library as cold start and lets hot content take half of the feed', () => {
    const confidence = computeProfileConfidence(profile(0), { pageCount: 0, topicCount: 0, dwellMs: 0 });
    expect(confidence).toBe(0);
    expect(resolveHotShare(confidence)).toBe(0.5);
  });

  it('falls back to 25% once the profile has real evidence, but never below the 10% floor', () => {
    const confidence = computeProfileConfidence(profile(200, 6), {
      pageCount: 400,
      topicCount: 6,
      dwellMs: 40 * 3_600_000,
    });
    expect(confidence).toBeGreaterThanOrEqual(0.5);
    expect(resolveHotShare(confidence)).toBe(0.25);
    expect(resolveHotShare(NaN)).toBe(0.5);
  });

  it('keeps a middle stage at 30% for partially built profiles', () => {
    const confidence = computeProfileConfidence(profile(60, 2), {
      pageCount: 80,
      topicCount: 2,
      dwellMs: 2 * 3_600_000,
    });
    expect(confidence).toBeGreaterThan(0.2);
    expect(confidence).toBeLessThan(0.5);
    expect(resolveHotShare(confidence)).toBe(0.3);
  });

  it('is monotonic: more pages, more dwell and more topics never lower the score', () => {
    const low = computeProfileConfidence(profile(10, 1), { pageCount: 20, topicCount: 1, dwellMs: 60_000 });
    const high = computeProfileConfidence(profile(120, 4), { pageCount: 500, topicCount: 4, dwellMs: 9 * 3_600_000 });
    expect(high).toBeGreaterThan(low);
  });
});
