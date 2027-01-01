import type {
  PlatformExploration,
  PlatformExplorationId,
} from '../types';
import type { InterestProfile } from './interestProfile';
import { cleanTitleForAnalysis, tokenizeWeighted, topTerms } from './textFeatures';

export interface ExplorationPlatformDefinition {
  id: PlatformExplorationId;
  name: string;
  primaryDomain: string;
  domains: readonly string[];
  siteUrl: string;
  searchUrl: (query: string) => string;
}

export interface PlatformUsageSnapshot {
  visitCount: number;
  pageCount: number;
  lastVisitTime: number;
  recentTitles: string[];
}

export interface PlatformHistorySnapshot {
  domain: string;
  title?: string;
  url: string;
  visitCount?: number;
  lastVisitTime: number;
}

export interface PlatformExplorationOptions {
  minVisits?: number;
  maxPlatforms?: number;
  maxKeywords?: number;
}

export const EXPLORATION_PLATFORMS: readonly ExplorationPlatformDefinition[] = [
  {
    id: 'xiaohongshu',
    name: '小红书',
    primaryDomain: 'xiaohongshu.com',
    domains: ['xiaohongshu.com', 'xhslink.com'],
    siteUrl: 'https://www.xiaohongshu.com/',
    searchUrl: (query) => `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(query)}`,
  },
  {
    id: 'douyin',
    name: '抖音',
    primaryDomain: 'douyin.com',
    domains: ['douyin.com', 'iesdouyin.com'],
    siteUrl: 'https://www.douyin.com/',
    searchUrl: (query) => `https://www.douyin.com/search/${encodeURIComponent(query)}`,
  },
  {
    id: 'bilibili',
    name: '哔哩哔哩',
    primaryDomain: 'bilibili.com',
    domains: ['bilibili.com', 'b23.tv'],
    siteUrl: 'https://www.bilibili.com/',
    searchUrl: (query) => `https://search.bilibili.com/all?keyword=${encodeURIComponent(query)}`,
  },
  {
    id: 'zhihu',
    name: '知乎',
    primaryDomain: 'zhihu.com',
    domains: ['zhihu.com'],
    siteUrl: 'https://www.zhihu.com/',
    searchUrl: (query) => `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(query)}`,
  },
  {
    id: 'weibo',
    name: '微博',
    primaryDomain: 'weibo.com',
    domains: ['weibo.com', 'weibo.cn'],
    siteUrl: 'https://weibo.com/',
    searchUrl: (query) => `https://s.weibo.com/weibo?q=${encodeURIComponent(query)}`,
  },
];

const PLATFORM_BY_ID = new Map<string, ExplorationPlatformDefinition>(
  EXPLORATION_PLATFORMS.map((platform) => [platform.id, platform]),
);

const MIN_PLATFORM_VISITS = 2;
const MAX_PLATFORMS = 4;
const MAX_KEYWORDS = 4;

const PLATFORM_STOP_TERMS = new Set([
  '小红书',
  '小红书搜索',
  'xiaohongshu',
  'xhslink',
  '抖音',
  'douyin',
  'iesdouyin',
  '哔哩哔哩',
  'bilibili',
  'b23',
  '知乎',
  'zhihu',
  '微博',
  'weibo',
]);

const GENERIC_HISTORY_STOP_TERMS = new Set([
  '你的生活指南',
  '生活指南',
  '记录美好生活',
  '记录',
  '美好',
  '生活',
  '首页',
  '发现',
  '推荐',
  '精选',
  '搜索',
]);

export function getExplorationPlatform(id: string): ExplorationPlatformDefinition | undefined {
  return PLATFORM_BY_ID.get(id);
}

export function isKnownNoFeedPlatformDomain(domain: string): boolean {
  const normalized = domain.trim().toLowerCase().replace(/\.$/, '');
  if (!normalized) return false;
  return EXPLORATION_PLATFORMS.some((platform) =>
    platform.domains.some((root) => normalized === root || normalized.endsWith(`.${root}`)),
  );
}

function normalizeKeyword(raw: string): string {
  return raw
    .replace(/[|｜·•]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 36);
}

function isUsableKeyword(value: string): boolean {
  if (value.length < 2 || value.length > 36) return false;
  if (PLATFORM_STOP_TERMS.has(value.toLowerCase())) return false;
  return /[a-z0-9\u4e00-\u9fa5]/i.test(value);
}

function collectProfileKeywords(profile: InterestProfile): string[] {
  const candidates: string[] = [];
  for (const item of profile.unresolvedQueries) candidates.push(item.query);
  for (const topic of profile.topicVectors) candidates.push(topic.title);
  for (const term of topTerms(profile.termWeights, 12)) candidates.push(term);
  return candidates;
}

function collectHistoryKeywords(titles: readonly string[]): string[] {
  const scores = new Map<string, number>();
  for (const title of titles) {
    const cleaned = cleanTitleForAnalysis(title);
    if (!cleaned) continue;
    for (const [term, weight] of tokenizeWeighted(cleaned)) {
      if (PLATFORM_STOP_TERMS.has(term) || GENERIC_HISTORY_STOP_TERMS.has(term)) continue;
      scores.set(term, (scores.get(term) ?? 0) + weight);
    }
  }
  return Array.from(scores.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([term]) => term);
}

export function buildPlatformUsageFromHistory(
  records: readonly PlatformHistorySnapshot[],
): Partial<Record<PlatformExplorationId, PlatformUsageSnapshot>> {
  const result: Partial<Record<PlatformExplorationId, PlatformUsageSnapshot>> = {};
  for (const record of records) {
    const domain = record.domain.trim().toLowerCase().replace(/\.$/, '');
    if (!domain) continue;
    for (const platform of EXPLORATION_PLATFORMS) {
      if (!platform.domains.some((root) => domain === root || domain.endsWith(`.${root}`))) continue;
      let usage = result[platform.id];
      if (!usage) {
        usage = { visitCount: 0, pageCount: 0, lastVisitTime: 0, recentTitles: [] };
        result[platform.id] = usage;
      }
      usage.visitCount += Math.max(1, record.visitCount || 1);
      usage.pageCount += 1;
      if (record.lastVisitTime > usage.lastVisitTime) usage.lastVisitTime = record.lastVisitTime;
      const title = record.title?.trim();
      if (usage.recentTitles.length < 40 && title && title !== record.url) {
        usage.recentTitles.push(title);
      }
    }
  }
  return result;
}

export function buildPlatformExplorations(
  profile: InterestProfile | null,
  usageByPlatform: Partial<Record<PlatformExplorationId, PlatformUsageSnapshot>>,
  options: PlatformExplorationOptions = {},
): PlatformExploration[] {
  const minVisits = options.minVisits ?? MIN_PLATFORM_VISITS;
  const maxPlatforms = options.maxPlatforms ?? MAX_PLATFORMS;
  const maxKeywords = options.maxKeywords ?? MAX_KEYWORDS;
  const globalKeywords = profile ? collectProfileKeywords(profile) : [];
  const results: PlatformExploration[] = [];

  for (const platform of EXPLORATION_PLATFORMS) {
    const usage = usageByPlatform[platform.id];
    if (!usage || usage.visitCount < minVisits) continue;

    const labels: string[] = [];
    const seen = new Set<string>();
    const push = (raw: string) => {
      if (labels.length >= maxKeywords) return;
      const clean = normalizeKeyword(raw);
      const key = clean.toLowerCase();
      if (!isUsableKeyword(clean) || seen.has(key)) return;
      seen.add(key);
      labels.push(clean);
    };

    for (const candidate of globalKeywords) push(candidate);
    if (labels.length < maxKeywords) {
      for (const candidate of collectHistoryKeywords(usage.recentTitles)) push(candidate);
    }

    results.push({
      id: platform.id,
      name: platform.name,
      domain: platform.primaryDomain,
      siteUrl: platform.siteUrl,
      visitCount: usage.visitCount,
      pageCount: usage.pageCount,
      lastVisitTime: usage.lastVisitTime,
      keywords: labels.map((query) => ({
        query,
        platformSearchUrl: platform.searchUrl(query),
        publicSearchQuery: `site:${platform.primaryDomain} ${query}`,
      })),
    });
  }

  return results
    .sort(
      (a, b) =>
        b.visitCount - a.visitCount ||
        b.pageCount - a.pageCount ||
        b.lastVisitTime - a.lastVisitTime,
    )
    .slice(0, maxPlatforms);
}
