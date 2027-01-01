import { getLocalDayKey, getLocalDayStart } from './date';

export type DailyDwellMap = Record<string, number>;
export type TodayDwellSource = 'daily' | 'legacy' | 'mixed' | 'none';

export interface TodayDwellSummary {
  ms: number;
  exactMs: number;
  legacyMs: number;
  source: TodayDwellSource;
}

const DAY_MS = 86_400_000;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeDailyDwellMs(value: unknown): DailyDwellMap | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;

  const result: DailyDwellMap = {};
  for (const [key, rawValue] of Object.entries(value as Record<string, unknown>)) {
    if (!DAY_KEY.test(key) || typeof rawValue !== 'number' || !Number.isFinite(rawValue) || rawValue <= 0) {
      continue;
    }
    const ms = Math.min(DAY_MS, Math.round(rawValue));
    if (ms > 0) result[key] = ms;
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Same exact URL can be imported more than once. Per-day maxima are idempotent
 * for repeated backups and avoid counting the same cumulative segment twice.
 */
export function mergeDailyDwellMaps(base: DailyDwellMap | undefined, incoming: DailyDwellMap | undefined): DailyDwellMap | undefined {
  if (!base && !incoming) return undefined;
  const result: DailyDwellMap = { ...(base ?? {}) };
  for (const [key, value] of Object.entries(incoming ?? {})) {
    result[key] = Math.max(result[key] ?? 0, value);
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Canonical URL variants are different stored rows (for example tracking query
 * parameters). Their per-day durations describe disjoint visits, so sum them.
 */
export function sumDailyDwellMaps(...maps: Array<DailyDwellMap | undefined>): DailyDwellMap | undefined {
  const result: DailyDwellMap = {};
  for (const map of maps) {
    for (const [key, value] of Object.entries(map ?? {})) {
      result[key] = (result[key] ?? 0) + value;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

export function getDailyDwellMs(daily: DailyDwellMap | undefined, dayKey: string): number {
  const value = daily?.[dayKey];
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

interface DwellSummaryInput {
  dailyDwellMs?: DailyDwellMap;
  totalDwellMs?: number;
  /** Canonical analysis pages expose the accumulated dwell as `dwellMs`. */
  dwellMs?: number;
  lastVisitTime: number;
}

/**
 * Daily records are authoritative. For old records without daily split data,
 * retain the previous cumulative estimate only when the row was last visited
 * today; this is explicitly marked as legacy/mixed so the UI does not present it
 * as a precise per-day measurement.
 */
export function summarizeTodayDwell(
  records: readonly DwellSummaryInput[],
  now = Date.now(),
): TodayDwellSummary {
  const dayKey = getLocalDayKey(now);
  const dayStart = getLocalDayStart(now);
  let exactMs = 0;
  let legacyMs = 0;

  for (const record of records) {
    const dailyMs = getDailyDwellMs(record.dailyDwellMs, dayKey);
    if (dailyMs > 0) {
      exactMs += dailyMs;
      continue;
    }

    const total = record.totalDwellMs ?? record.dwellMs;
    if (
      typeof total === 'number'
      && Number.isFinite(total)
      && total > 0
      && record.lastVisitTime >= dayStart
    ) {
      legacyMs += Math.min(DAY_MS, Math.round(total));
    }
  }

  const ms = exactMs + legacyMs;
  const source: TodayDwellSource =
    exactMs > 0 && legacyMs > 0
      ? 'mixed'
      : exactMs > 0
        ? 'daily'
        : legacyMs > 0
          ? 'legacy'
          : 'none';

  return { ms, exactMs, legacyMs, source };
}
