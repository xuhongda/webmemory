import type { HotPlatformId } from '../types';
import { RANKING_PROFILE } from './rankingProfile';
import type { LocaleId } from './localeProfile';
import {
  BLOCKED_HOT_FAMILIES,
  BLOCKED_HOT_KEYWORDS,
  isBlockedHotTopic,
  resolveTopicFamily,
  type TopicFamily,
} from './topicFamilies';

/** 热榜原始条目：只有标题、链接、名次，不带热度数值也不带正文。 */
export interface HotCandidate {
  platform: HotPlatformId;
  externalId: string;
  url: string;
  title: string;
  /** 榜单原始名次，仅内部用于切头部与排序，不对外展示。 */
  rank: number;
  crawledAt: number;
  family?: TopicFamily;
  /** 平台自带的封面与极短摘要；没有就留空，卡片按无图渲染。 */
  coverUrl?: string;
  summary?: string;
  author?: string;
}

export interface PickHotOptions {
  limit: number;
  /** 画像置信度（0–1），决定相关性门槛与是否允许广谱条目。 */
  confidence: number;
  /** 由调用方注入的相关性打分，保持本模块纯函数、可单测。 */
  relevanceOf?: (item: HotCandidate) => number;
  blockedFamilies?: readonly TopicFamily[];
  blockedKeywords?: readonly string[];
  /** 榜单只保留这个时间窗内的条目，避免旧榜单反复出现。 */
  maxAgeMs?: number;
  now?: number;
  /** 榜单语言：决定题材家族词典与屏蔽词表。 */
  locale?: LocaleId;
}

/** 冷启动不设相关性门槛，但仍按相关性优先排序。 */
export const HOT_HEAD_CUTOFF = RANKING_PROFILE.hot.headCut;
/** 界面热点标识只覆盖切掉公共头部后的前几条，避免一屏出现大量火焰。 */
export const HOT_BADGE_MAX_RANK = HOT_HEAD_CUTOFF + 4;
const DEFAULT_MAX_AGE_MS = RANKING_PROFILE.hot.maxAgeHours * 3_600_000;

export interface HotBadgeInput {
  sourceType?: string | null;
  hotRank?: number | null;
}

export function isTopHotRecommendation(item: HotBadgeInput): boolean {
  return (
    item.sourceType === 'hot' &&
    typeof item.hotRank === 'number' &&
    Number.isFinite(item.hotRank) &&
    item.hotRank > HOT_HEAD_CUTOFF &&
    item.hotRank <= HOT_BADGE_MAX_RANK
  );
}

function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}

/**
 * 切掉榜单头部：前几名对所有人完全一致，属于「全员同一份清单」，
 * 取中段才有题材多样性，也更像「别人的兴趣边界」而不是公共广播。
 */
export function cutHotHead(items: readonly HotCandidate[], headCut: number = HOT_HEAD_CUTOFF): HotCandidate[] {
  return items.filter((item) => item.rank > headCut);
}

/** 打题材家族标签；已标注的保留，未标注的按标题推断。 */
export function assignFamilies(items: readonly HotCandidate[], locale: LocaleId = 'zh-CN'): HotCandidate[] {
  return items.map((item) => ({ ...item, family: item.family ?? resolveTopicFamily(item.title, undefined, locale) }));
}

/**
 * 从热榜中段挑出可以进池的条目：
 * 去重 → 切头部 → 时效窗口 → 屏蔽 → 相关性门槛（按置信度放宽）→ 家族打散。
 */
export function pickHotMidRange(
  items: readonly HotCandidate[],
  options: PickHotOptions,
): HotCandidate[] {
  const now = options.now ?? Date.now();
  const maxAge = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  const blockedFamilies = options.blockedFamilies ?? BLOCKED_HOT_FAMILIES;
  const blockedKeywords = options.blockedKeywords;
  const locale = options.locale ?? 'zh-CN';
  const relevanceOf = options.relevanceOf ?? (() => 0);

  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  const cleaned: HotCandidate[] = [];
  for (const item of [...items].sort((a, b) => a.rank - b.rank)) {
    if (!item.title.trim() || !item.url) continue;
    if (item.rank <= HOT_HEAD_CUTOFF) continue;
    if (now - item.crawledAt > maxAge) continue;
    if (seenIds.has(item.externalId)) continue;
    const titleKey = normalizeTitle(item.title);
    if (titleKey.length >= RANKING_PROFILE.hot.minTitleKeyLength && seenTitles.has(titleKey)) continue;
    const family = item.family ?? resolveTopicFamily(item.title, undefined, locale);
    if (isBlockedHotTopic(item.title, family, blockedFamilies, blockedKeywords, locale)) continue;
    seenIds.add(item.externalId);
    seenTitles.add(titleKey);
    cleaned.push({ ...item, family });
  }

  // 相关性门槛随置信度收紧：冷启动允许「广谱但看起来不相干」的条目进来，
  // 画像成立后只保留与兴趣真正对得上的部分。
  const gate =
    options.confidence >= RANKING_PROFILE.explore.thresholds.warm
      ? RANKING_PROFILE.hot.gateEstablished
      : options.confidence >= RANKING_PROFILE.explore.thresholds.cold
        ? RANKING_PROFILE.hot.gatePartial
        : 0;
  const scored = cleaned
    .map((item) => ({ item, relevance: Math.max(0, relevanceOf(item)) }))
    .filter((entry) => entry.relevance >= gate)
    .sort((a, b) => b.relevance - a.relevance || a.item.rank - b.item.rank);

  // 家族打散：每类先取一条，再回头补第二条，避免同一个题材占满一批。
  const picked: HotCandidate[] = [];
  const familyCounts = new Map<string, number>();
  for (let round = 0; round < RANKING_PROFILE.hot.familyRounds && picked.length < options.limit; round += 1) {
    for (const entry of scored) {
      if (picked.length >= options.limit) break;
      if (picked.includes(entry.item)) continue;
      const family = entry.item.family ?? '其他';
      const used = familyCounts.get(family) ?? 0;
      if (used > round) continue;
      familyCounts.set(family, used + 1);
      picked.push(entry.item);
    }
  }

  return picked;
}
