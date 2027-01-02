import { describe, expect, it } from 'vitest';
import {
  AFFINITY_NEUTRAL,
  classifyConsumption,
  nextFamilyAffinity,
  resolveAffinityWeight,
  SHALLOW_TTL_MS,
} from '../analysis/consumption';

const NOW = 1_770_000_000_000;

describe('effective consumption classification', () => {
  it('does not treat a click alone as interest', () => {
    expect(classifyConsumption({ opened: true, dwellMs: 3_000, scrollRatio: 0.05 })).toBe('shallow');
    expect(classifyConsumption({ opened: false })).toBe('skip');
  });

  it('counts a long dwell or deep scroll as a real read', () => {
    expect(classifyConsumption({ opened: true, dwellMs: 25_000, scrollRatio: 0.1 })).toBe('deep');
    expect(classifyConsumption({ opened: true, dwellMs: 8_000, scrollRatio: 0.8 })).toBe('deep');
    expect(classifyConsumption({ opened: true, dwellMs: 1_000, favorited: true })).toBe('deep');
  });

  it('treats mid-length reads as neutral instead of punishing them', () => {
    expect(classifyConsumption({ opened: true, dwellMs: 9_000, scrollRatio: 0.4 })).toBe('skip');
  });
});

describe('family affinity feedback', () => {
  it('nudges weights by small steps so one misclick cannot flip the feed', () => {
    expect(nextFamilyAffinity(AFFINITY_NEUTRAL, 'deep').weight).toBeCloseTo(1.08, 3);
    const shallow = nextFamilyAffinity(AFFINITY_NEUTRAL, 'shallow', NOW);
    expect(shallow.weight).toBeCloseTo(0.85, 3);
    expect(shallow.expiresAt).toBe(NOW + SHALLOW_TTL_MS);
  });

  it('clamps to [0.7, 1.3] and leaves skip untouched', () => {
    let weight = 1;
    for (let i = 0; i < 10; i += 1) weight = nextFamilyAffinity(weight, 'deep').weight;
    expect(weight).toBe(1.3);
    let low = 1;
    for (let i = 0; i < 10; i += 1) low = nextFamilyAffinity(low, 'shallow').weight;
    expect(low).toBe(0.7);
    expect(nextFamilyAffinity(0.9, 'skip').weight).toBe(0.9);
  });

  it('expires shallow penalties so interest can come back', () => {
    const record = { weight: 0.8, expiresAt: NOW - 1 };
    expect(resolveAffinityWeight(record, NOW)).toBe(AFFINITY_NEUTRAL);
    expect(resolveAffinityWeight({ weight: 0.8 }, NOW)).toBe(0.8);
    expect(resolveAffinityWeight(undefined, NOW)).toBe(AFFINITY_NEUTRAL);
  });
});
