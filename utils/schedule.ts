import type { FollowScheduleMode } from '../types';

export const MIN_POLL_INTERVAL_MINUTES = 5;
export const DEFAULT_POLL_INTERVAL_MINUTES = 60;
export const MAX_MANUAL_POLL_INTERVAL_MINUTES = 10_080;
export const MAX_ADAPTIVE_POLL_INTERVAL_MINUTES = 1_440;
export const ADAPTIVE_SHORTEN_FACTOR = 0.5;
export const ADAPTIVE_LENGTHEN_FACTOR = 2;
export const RECENT_ACTIVITY_WINDOW_MS = 24 * 60 * 60_000;
export const RECENT_ACTIVITY_CHANGE_THRESHOLD = 3;
export const STABLE_DURATION_MS = 24 * 60 * 60_000;
export const STABLE_CHECK_THRESHOLD = 12;
export const MAX_FAILURE_BACKOFF_MINUTES = 120;

export interface AdaptiveIntervalInput {
  mode?: FollowScheduleMode;
  baseIntervalMinutes?: number;
  effectiveIntervalMinutes?: number;
  unchangedCheckCount?: number;
  recentChangeCount?: number;
  lastActivityAt?: number;
  createdAt?: number;
  now?: number;
  hasUpdate?: boolean;
}

export function clampPollInterval(
  value: number | undefined,
  min = MIN_POLL_INTERVAL_MINUTES,
  max = MAX_MANUAL_POLL_INTERVAL_MINUTES,
): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : DEFAULT_POLL_INTERVAL_MINUTES;
  return Math.max(min, Math.min(max, numeric));
}

export function getScheduleMode(value: FollowScheduleMode | undefined): FollowScheduleMode {
  return value === 'manual' ? 'manual' : 'auto';
}

export function getEffectiveIntervalMinutes(
  record: {
    intervalMinutes?: number;
    effectiveIntervalMinutes?: number;
    scheduleMode?: FollowScheduleMode;
  },
  fallback = DEFAULT_POLL_INTERVAL_MINUTES,
): number {
  if (getScheduleMode(record.scheduleMode) === 'manual') {
    return clampPollInterval(record.intervalMinutes, MIN_POLL_INTERVAL_MINUTES, MAX_MANUAL_POLL_INTERVAL_MINUTES);
  }
  return clampPollInterval(
    record.effectiveIntervalMinutes ?? record.intervalMinutes ?? fallback,
    MIN_POLL_INTERVAL_MINUTES,
    MAX_ADAPTIVE_POLL_INTERVAL_MINUTES,
  );
}

export function extractHttpStatus(error?: string): number | undefined {
  const match = /HTTP\s+(\d{3})/i.exec(error ?? '');
  if (!match) return undefined;
  const status = Number(match[1]);
  return Number.isFinite(status) ? status : undefined;
}

export function getFailureBackoffMinutes(
  failureCount: number,
  error?: string,
  baseIntervalMinutes = DEFAULT_POLL_INTERVAL_MINUTES,
): number {
  const count = Math.max(1, Math.floor(failureCount));
  const exponential = 5 * 2 ** (count - 1);
  const status = extractHttpStatus(error);
  const cap = status === 401 || status === 403 || status === 404 || status === 410 || status === 429 || status === 503
    ? 60
    : MAX_FAILURE_BACKOFF_MINUTES;
  const base = clampPollInterval(baseIntervalMinutes, MIN_POLL_INTERVAL_MINUTES, MAX_ADAPTIVE_POLL_INTERVAL_MINUTES);
  return Math.min(cap, Math.max(MIN_POLL_INTERVAL_MINUTES, Math.round(Math.min(exponential, base * 2))));
}

export function shouldLengthenInterval(input: AdaptiveIntervalInput): boolean {
  if (input.hasUpdate) return false;
  const now = input.now ?? Date.now();
  const lastActivity = input.lastActivityAt ?? input.createdAt ?? 0;
  const stableByTime = lastActivity > 0 && now - lastActivity >= STABLE_DURATION_MS;
  const stableByChecks = (input.unchangedCheckCount ?? 0) >= STABLE_CHECK_THRESHOLD;
  return stableByTime || stableByChecks;
}

export function getAdaptiveIntervalMinutes(input: AdaptiveIntervalInput): number {
  const now = input.now ?? Date.now();
  const mode = getScheduleMode(input.mode);
  if (mode === 'manual') {
    return clampPollInterval(input.baseIntervalMinutes, MIN_POLL_INTERVAL_MINUTES, MAX_MANUAL_POLL_INTERVAL_MINUTES);
  }

  const current = clampPollInterval(
    input.effectiveIntervalMinutes ?? input.baseIntervalMinutes ?? DEFAULT_POLL_INTERVAL_MINUTES,
    MIN_POLL_INTERVAL_MINUTES,
    MAX_ADAPTIVE_POLL_INTERVAL_MINUTES,
  );

  if (input.hasUpdate) {
    const recentChanges = input.recentChangeCount ?? 0;
    if (
      recentChanges >= RECENT_ACTIVITY_CHANGE_THRESHOLD &&
      current > MIN_POLL_INTERVAL_MINUTES
    ) {
      return Math.max(MIN_POLL_INTERVAL_MINUTES, Math.floor(current * ADAPTIVE_SHORTEN_FACTOR));
    }
    return current;
  }

  if (shouldLengthenInterval(input) && current < MAX_ADAPTIVE_POLL_INTERVAL_MINUTES) {
    return Math.min(
      MAX_ADAPTIVE_POLL_INTERVAL_MINUTES,
      Math.max(current + 1, Math.round(current * ADAPTIVE_LENGTHEN_FACTOR)),
    );
  }

  return current;
}

export function nextAdaptiveCheckAt(
  now: number,
  intervalMinutes: number,
  jitterRatio = 0.1,
): number {
  const intervalMs = intervalMinutes * 60_000;
  const jitter = Math.round((Math.random() * 2 - 1) * intervalMs * jitterRatio);
  return Math.max(now + 60_000, now + intervalMs + jitter);
}

export function nextRecentWindowStart(
  previousStartAt: number | undefined,
  now: number,
): number {
  if (previousStartAt && now - previousStartAt <= RECENT_ACTIVITY_WINDOW_MS) return previousStartAt;
  return now;
}
