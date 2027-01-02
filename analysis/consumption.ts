import { RANKING_PROFILE } from './rankingProfile';

/**
 * 有效消费判定与题材亲和度：点击不算兴趣，读完才算。
 * 只用「停留时长 + 滚动进度 + 是否收藏」三种本地信号，不依赖任何外部上报。
 */
export type Consumption = 'deep' | 'shallow' | 'skip';

export const AFFINITY_MIN = 0.7;
export const AFFINITY_MAX = 1.3;
export const AFFINITY_NEUTRAL = 1;
const CONSUMPTION = RANKING_PROFILE.consumption;
export const SHALLOW_TTL_MS = CONSUMPTION.ttlDays * 86_400_000;
export const DEEP_DWELL_MS = CONSUMPTION.deepDwellMs;
export const DEEP_SCROLL_RATIO = CONSUMPTION.deepScrollRatio;
export const SHALLOW_DWELL_MS = CONSUMPTION.shallowDwellMs;
export const SHALLOW_SCROLL_RATIO = CONSUMPTION.shallowScrollRatio;

export interface ConsumptionInput {
  opened: boolean;
  dwellMs?: number;
  /** 打开后的阅读进度 0–1；拿不到就传 0。 */
  scrollRatio?: number;
  favorited?: boolean;
}

/**
 * deep：收藏过，或停留 ≥20s，或滚动 ≥70%；
 * shallow：打开了但 <5s 且几乎没往下读（标题党/好奇反馈）；
 * skip：没打开——不单独定罪，可能只是这一条不合口味。
 */
export function classifyConsumption(input: ConsumptionInput): Consumption {
  if (!input.opened) return 'skip';
  if (input.favorited) return 'deep';
  const dwell = Math.max(0, input.dwellMs ?? 0);
  const scroll = Math.max(0, Math.min(1, input.scrollRatio ?? 0));
  if (dwell >= DEEP_DWELL_MS || scroll >= DEEP_SCROLL_RATIO) return 'deep';
  if (dwell < SHALLOW_DWELL_MS && scroll < SHALLOW_SCROLL_RATIO) return 'shallow';
  return 'skip';
}

export interface AffinityUpdate {
  weight: number;
  /** 降权带 TTL，到期自动回中性，避免一次误点永久拉黑一个题材。 */
  expiresAt?: number;
}

function clampWeight(value: number): number {
  if (!Number.isFinite(value)) return AFFINITY_NEUTRAL;
  return Math.round(Math.max(AFFINITY_MIN, Math.min(AFFINITY_MAX, value)) * 1000) / 1000;
}

/** 单次有效阅读 +8%，单次秒退 -15%；步长比一次性积分更抗噪。 */
export function nextFamilyAffinity(
  previous: number,
  signal: Consumption,
  now = Date.now(),
): AffinityUpdate {
  const base = clampWeight(previous);
  if (signal === 'deep') return { weight: clampWeight(base * CONSUMPTION.deepStep) };
  if (signal === 'shallow') return { weight: clampWeight(base * CONSUMPTION.shallowStep), expiresAt: now + SHALLOW_TTL_MS };
  return { weight: base };
}

/** 过期或从未更新的家族回到中性权重。 */
export function resolveAffinityWeight(
  record: { weight: number; expiresAt?: number } | undefined,
  now = Date.now(),
): number {
  if (!record) return AFFINITY_NEUTRAL;
  if (record.expiresAt !== undefined && record.expiresAt <= now) return AFFINITY_NEUTRAL;
  return clampWeight(record.weight);
}
