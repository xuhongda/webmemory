import { describe, expect, it } from 'vitest';
import {
  getAdaptiveIntervalMinutes,
  getEffectiveIntervalMinutes,
  getFailureBackoffMinutes,
  nextRecentWindowStart,
} from '../utils/schedule';

const HOUR = 60 * 60_000;

describe('adaptive polling schedule', () => {
  it('keeps manual intervals exact and clamps them', () => {
    expect(getAdaptiveIntervalMinutes({
      mode: 'manual',
      baseIntervalMinutes: 360,
      effectiveIntervalMinutes: 30,
    })).toBe(360);
    expect(getEffectiveIntervalMinutes({
      scheduleMode: 'manual',
      intervalMinutes: 100_000,
    })).toBe(10_080);
  });

  it('shortens after repeated updates within the activity window', () => {
    const now = 1_000_000;
    const interval = getAdaptiveIntervalMinutes({
      mode: 'auto',
      baseIntervalMinutes: 60,
      effectiveIntervalMinutes: 60,
      hasUpdate: true,
      recentChangeCount: 3,
      now,
    });
    expect(interval).toBe(30);

    expect(getAdaptiveIntervalMinutes({
      mode: 'auto',
      effectiveIntervalMinutes: 30,
      hasUpdate: true,
      recentChangeCount: 4,
      now,
    })).toBe(15);
  });

  it('does not shorten before enough recent changes', () => {
    expect(getAdaptiveIntervalMinutes({
      mode: 'auto',
      effectiveIntervalMinutes: 60,
      hasUpdate: true,
      recentChangeCount: 2,
    })).toBe(60);
  });

  it('lengthens stable sources by time or consecutive checks', () => {
    expect(getAdaptiveIntervalMinutes({
      mode: 'auto',
      effectiveIntervalMinutes: 60,
      hasUpdate: false,
      lastActivityAt: Date.now() - 25 * HOUR,
      createdAt: Date.now() - 30 * HOUR,
      now: Date.now(),
    })).toBe(120);

    expect(getAdaptiveIntervalMinutes({
      mode: 'auto',
      effectiveIntervalMinutes: 60,
      hasUpdate: false,
      unchangedCheckCount: 12,
      now: Date.now(),
    })).toBe(120);
  });

  it('caps adaptive intervals at 24 hours', () => {
    expect(getAdaptiveIntervalMinutes({
      mode: 'auto',
      effectiveIntervalMinutes: 1_440,
      hasUpdate: false,
      unchangedCheckCount: 12,
    })).toBe(1_440);
  });

  it('resets the recent activity window after 24 hours', () => {
    const start = 100_000;
    expect(nextRecentWindowStart(start, start + 25 * HOUR)).toBe(start + 25 * HOUR);
    expect(nextRecentWindowStart(start, start + HOUR)).toBe(start);
  });

  it('uses exponential failure backoff and respects permanent HTTP errors', () => {
    expect(getFailureBackoffMinutes(1, 'HTTP 500')).toBe(5);
    expect(getFailureBackoffMinutes(2, 'HTTP 500')).toBe(10);
    expect(getFailureBackoffMinutes(3, 'HTTP 500')).toBe(20);
    expect(getFailureBackoffMinutes(10, 'HTTP 500')).toBe(120);
    expect(getFailureBackoffMinutes(10, 'HTTP 429')).toBe(60);
    expect(getFailureBackoffMinutes(10, 'HTTP 404')).toBe(60);
  });
});
