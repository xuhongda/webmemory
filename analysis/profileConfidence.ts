import type { InterestProfile } from './interestProfile';
import { RANKING_PROFILE } from './rankingProfile';

/**
 * 热点在信息流里的占比由「画像置信度」决定，而不是固定上限：
 * 库很空的时候用户自己也不知道兴趣是什么，此时给热点多让位；画像一旦成立就自动退回探索位。
 */
const EXPLORE = RANKING_PROFILE.explore;
export const HOT_SHARE_FLOOR = EXPLORE.shares.floor;
export const HOT_SHARE_CEIL = EXPLORE.shares.ceil;

export interface ProfileConfidenceStats {
  /** 近半年的去重页面数。 */
  pageCount: number;
  /** 收敛出的主题数量。 */
  topicCount: number;
  /** 累计停留时长（毫秒）。 */
  dwellMs: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function logScale(value: number, saturation: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return clamp01(Math.log10(1 + value) / saturation);
}

/**
 * 把「画像有多可信」压成一个 0–1 的数：页面数、主题数、词表大小、停留时长四路合成。
 * 指数衰减让冷启动期直接落在低位（<0.25），而不是靠经验值拍一个占比。
 */
export function computeProfileConfidence(
  profile: InterestProfile,
  stats: ProfileConfidenceStats,
): number {
  const termCount = Object.keys(profile.termWeights).length;
  const topicCount = Math.max(stats.topicCount, profile.topicVectors.length);
  // 饱和曲线故意压得平：几十页、几十个词还不足以称得上「画像成立」，
  // 否则冷启动期会被过早判成稳定期，热点直接被压到 15%。
  const pageStrength = logScale(stats.pageCount, EXPLORE.saturation.pageCount);
  const topicStrength = clamp01(topicCount / EXPLORE.saturation.pageCount);
  const termStrength = clamp01(termCount / EXPLORE.saturation.termCount);
  const dwellStrength = logScale(stats.dwellMs / 60_000, EXPLORE.saturation.dwellMinutes);
  const confidence =
    EXPLORE.weights.page * pageStrength +
    EXPLORE.weights.topic * topicStrength +
    EXPLORE.weights.term * termStrength +
    EXPLORE.weights.dwell * dwellStrength;
  return Math.round(clamp01(confidence) * 1000) / 1000;
}

/** 置信度 → 热点占比：<0.25 取 0.5，0.25–0.5 取 0.3，其余 0.15，并夹在 [0.1, 0.5]。 */
export function resolveHotShare(confidence: number): number {
  const value = clamp01(confidence);
  const share =
    value < EXPLORE.thresholds.cold
      ? EXPLORE.shares.cold
      : value < EXPLORE.thresholds.warm
        ? EXPLORE.shares.warm
        : EXPLORE.shares.stable;
  return Math.max(HOT_SHARE_FLOOR, Math.min(HOT_SHARE_CEIL, share));
}
