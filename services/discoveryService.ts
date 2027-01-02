import type {
  AutoSourceDomainDecision,
  DiscoverPreferences,
  DiscoverViewMode,
  DiscoveryOverview,
  FavoriteRecord,
  FeedRecord,
  PlatformExplorationId,
  RecommendationRecord,
  SearchEngineId,
} from '../types';
import { DiscoveryRepository } from '../database/discoveryRepository';
import { InsightRepository } from '../database/insightRepository';
import { HistoryRepository } from '../database/historyRepository';
import { SettingsRepository } from '../database/settingsRepository';
import { database, type WebMemoryDatabase } from '../database/db';
import { buildInterestProfile } from '../analysis/interestProfile';
import type { InterestProfile } from '../analysis/interestProfile';
import { selectSeedSources } from '../analysis/sourceSelection';
import {
  buildPlatformExplorations,
  buildPlatformUsageFromHistory,
  getExplorationPlatform,
  isKnownNoFeedPlatformDomain,
} from '../analysis/platformExploration';
import {
  makeExternalId,
  scoreCandidates,
  type RawCandidateItem,
  type ScoredCandidate,
} from '../analysis/discoveryScoring';
import { composeFeed } from '../analysis/feedComposition';
import { interleaveFeed } from '../analysis/feedInterleave';
import { RANKING_PROFILE } from '../analysis/rankingProfile';
import { resolveLocaleId, type LocaleId } from '../analysis/localeProfile';
import { canonicalizeUrl } from '../analysis/canonical';
import {
  crawlWebSearch,
  discoverAndVerifyFeeds,
  crawlFeed,
  isTransientSearchError,
  type FetchedFeed,
  type WebSearchOutcome,
} from '../collectors/webCrawler';
import { hasCrawlPermissions } from './permissionService';
import { HotSourceService } from './hotSourceService';
import { ExposureService } from './exposureService';
import { AffinityRepository } from '../database/affinityRepository';
import type { ProfileConfidenceStats } from '../analysis/profileConfidence';
import type { Consumption } from '../analysis/consumption';
import {
  AUTO_DISCOVERY_ENABLED_KEY,
  AUTO_FOLLOW_MIN_DWELL_MS,
  AUTO_FOLLOW_MIN_VISITS,
  AUTO_FOLLOW_WINDOW_MS,
  AUTO_REFRESH_INTERVAL_MS,
  AUTO_SOURCE_DECISIONS_KEY,
  DEFAULT_DISCOVERY_SOURCES,
  type DefaultDiscoverySource,
  DEFAULT_FEED_INTERVAL_MINUTES,
  DEFAULT_FOLLOWING_INTERVAL_MINUTES,
  DEFAULT_SOURCE_RETRY_MS,
  DISCOVER_SEARCH_ENGINE_KEY,
  DISCOVER_SEARCH_ENGINE_REGION_MIGRATED_KEY,
  DISCOVER_VIEW_MODE_KEY,
  DISCOVERY_BLOCKED_TOPICS_KEY,
  DISCOVERY_CUSTOM_INTERESTS_KEY,
  DISCOVERY_ENABLED_KEY,
  FOLLOWING_INTERVAL_KEY,
  LAST_AUTO_REFRESH_KEY,
  LAST_BOOTSTRAP_KEY,
  BOOTSTRAP_COOLDOWN_MS,
  TRIED_DOMAINS_KEY,
  UPDATE_NOTIFICATIONS_KEY,
} from './discoverConfig';
import { getDomainFromUrl, isSupportedWebUrl } from '../utils/url';
import { assertSafePublicHttpUrl } from '../utils/urlSafety';
import {
  getAdaptiveIntervalMinutes,
  getEffectiveIntervalMinutes,
  getFailureBackoffMinutes,
  nextRecentWindowStart,
} from '../utils/schedule';
import { notifyDataChanged } from '../utils/events';
import { getLocalDayStart } from '../utils/date';
import {
  getRecommendedSearchEngine,
  getSearchEngineFallbackOrder,
  getSearchEngineLabel,
} from '../utils/searchEngines';

const LOW_FEED_DOMAIN_PATTERN = /(^|\.)(google\.[a-z.]+|bing\.com|baidu\.com|duckduckgo\.com|so\.com|sogou\.com)$/i;

/** 搜索结果页、登录型平台等不适合自动建立网页/订阅监控的域名。 */
export function isLowSignalFollowDomain(domain: string): boolean {
  const normalized = domain.trim().toLowerCase().replace(/\.$/, '');
  return LOW_FEED_DOMAIN_PATTERN.test(normalized) || isKnownNoFeedPlatformDomain(normalized);
}

const SOURCE_DISCOVERY_TIMEOUT_MS = 6_000;
const FEED_FETCH_TIMEOUT_MS = 8_000;
const FIRST_RUN_BUILTIN_SOURCE_LIMIT = 8;
/** 推荐池深度：够翻三四批，又不至于把低频内容也塞进来。 */
const FEED_POOL_LIMIT = RANKING_PROFILE.pool.limit;
/** 单域名放宽的硬顶：再少源也不让同一个站铺满整条信息流。 */
/**
 * 两类新输入的内部开关。默认开启，但都单独可控：
 * 一旦热点取数持续失败或数据难看，只关这一个常量即可回到纯订阅源行为，不涉及数据迁移。
 */
const HOT_ENABLED = true;
const LOCAL_ENABLED = true;

function sanitizeViewMode(value: unknown): DiscoverViewMode {
  return value === 'list' ? 'list' : 'card';
}

const SEARCH_ENGINE_IDS = new Set<SearchEngineId>(['baidu', 'bing', 'duckduckgo']);

function sanitizeSearchEngine(value: unknown): SearchEngineId {
  return typeof value === 'string' && SEARCH_ENGINE_IDS.has(value as SearchEngineId)
    ? (value as SearchEngineId)
    : 'duckduckgo';
}

function cleanStringList(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const raw of value) {
    if (typeof raw !== 'string') continue;
    const trimmed = raw.trim().slice(0, maxLength);
    if (!trimmed || result.includes(trimmed)) continue;
    result.push(trimmed);
    if (result.length >= maxItems) break;
  }
  return result;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const runnerCount = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: runnerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex;
        nextIndex += 1;
        results[index] = await worker(items[index]!, index);
      }
    }),
  );
  return results;
}

export type DiscoveryRefreshStage = 'sources' | 'articles' | 'ranking';

export interface DiscoveryRefreshProgress {
  stage: DiscoveryRefreshStage;
  done: number;
  total: number;
}

interface DiscoveryRefreshOptions {
  discoverSources?: boolean;
  force?: boolean;
  onProgress?: (progress: DiscoveryRefreshProgress) => void;
}

interface SearchAttempt {
  engine: SearchEngineId;
  outcome?: WebSearchOutcome;
  error?: string;
}

function describeSearchAttempt(attempt: SearchAttempt): string {
  const label = getSearchEngineLabel(attempt.engine);
  if (attempt.error) return `${label}请求失败：${attempt.error}`;
  if (attempt.outcome?.blocked) return `${label}触发反爬或人机验证`;
  return `${label}未取得有效结果`;
}

function formatSuccessfulSearchMessage(
  query: string,
  attempts: SearchAttempt[],
  successful: SearchAttempt,
): string {
  const successMessage = successful.outcome?.message ?? '获取到搜索结果';
  const first = attempts[0];
  if (!first || first.engine === successful.engine) {
    return `「${query}」：${successMessage}`;
  }
  const firstProblem = first.error
    ? `请求失败（${first.error}）`
    : first.outcome?.blocked
      ? '触发反爬或人机验证'
      : '未取得有效结果';
  return `「${query}」：${getSearchEngineLabel(first.engine)}${firstProblem}，已自动切换${getSearchEngineLabel(successful.engine)}；${successMessage}`;
}

function formatFailedSearchMessage(query: string, attempts: SearchAttempt[]): string {
  if (attempts.length === 0) {
    return `「${query}」：搜索源均因前一次拦截、限流或网络错误被暂时跳过，请稍后重试或手动打开搜索页。`;
  }
  return `「${query}」：${attempts.map(describeSearchAttempt).join('；')}`;
}

function clampInterval(value: unknown): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : DEFAULT_FOLLOWING_INTERVAL_MINUTES;
  return Math.max(5, Math.min(10_080, numeric));
}

export class DiscoveryService {
  readonly repository: DiscoveryRepository;
  private readonly insightRepository: InsightRepository;
  private readonly historyRepository: HistoryRepository;
  private readonly settingsRepository: SettingsRepository;
  private readonly affinityRepository: AffinityRepository;
  private readonly hotSource: HotSourceService;
  private readonly exposureSource: ExposureService;
  /** 首跑探测订阅源时已经拉过的 RSS，正式入库后直接复用，避免同一批源请求两次。 */
  private readonly prefetchedFeeds = new Map<string, FetchedFeed>();

  constructor(private readonly db: WebMemoryDatabase = database) {
    this.repository = new DiscoveryRepository(db);
    this.insightRepository = new InsightRepository(db);
    this.historyRepository = new HistoryRepository(db);
    this.settingsRepository = new SettingsRepository(db);
    this.affinityRepository = new AffinityRepository(db);
    this.hotSource = new HotSourceService(this.settingsRepository);
    // 与当前服务共用同一个数据库实例：测试库与真实库不会互相串数据。
    this.exposureSource = new ExposureService(db);
  }

  /** 画像统计口径：页面数、主题数、累计停留时长，用来算「画像有多可信」。 */
  private async getProfileStats(): Promise<ProfileConfidenceStats> {
    const since = Date.now() - 180 * 86_400_000;
    const recent = await this.historyRepository.getRecentSince(since, 30_000).catch(() => []);
    const dwellMs = recent.reduce((sum, record) => sum + (record.totalDwellMs ?? 0), 0);
    return { pageCount: recent.length, topicCount: 0, dwellMs };
  }

  private async getFeedbackMap(): Promise<Record<string, 'up' | 'down'>> {
    return this.settingsRepository.getValue<Record<string, 'up' | 'down'>>('insightUrlFeedback', {});
  }

  private async migrateLegacySearchEngine(): Promise<void> {
    const migrated = await this.settingsRepository.getValue<boolean>(
      DISCOVER_SEARCH_ENGINE_REGION_MIGRATED_KEY,
      false,
    );
    if (migrated) return;

    const current = await this.settingsRepository.getValue<SearchEngineId | null>(
      DISCOVER_SEARCH_ENGINE_KEY,
      null,
    );
    if (current === null || current === 'duckduckgo' || !SEARCH_ENGINE_IDS.has(current)) {
      await this.settingsRepository.setValue(DISCOVER_SEARCH_ENGINE_KEY, getRecommendedSearchEngine());
    }
    await this.settingsRepository.setValue(DISCOVER_SEARCH_ENGINE_REGION_MIGRATED_KEY, true);
  }

  private async getSearchEngine(): Promise<SearchEngineId> {
    await this.migrateLegacySearchEngine();
    return sanitizeSearchEngine(
      await this.settingsRepository.getValue<SearchEngineId>(DISCOVER_SEARCH_ENGINE_KEY, 'duckduckgo'),
    );
  }

  async buildProfile() {
    const [bundles, feedback, blockedTopicKeys, customInterests, stored, favorites] = await Promise.all([
      this.insightRepository.listBundles(true),
      this.getFeedbackMap(),
      this.settingsRepository.getValue<string[]>(DISCOVERY_BLOCKED_TOPICS_KEY, []),
      this.settingsRepository.getValue<string[]>(DISCOVERY_CUSTOM_INTERESTS_KEY, []),
      this.repository.listStoredRecommendations(),
      this.repository.listFavorites(),
    ]);
    const recommendationFeedback = stored
      .filter((item): item is RecommendationRecord & { feedback: 'up' | 'down' } => Boolean(item.feedback))
      .map((item) => ({
        feedback: item.feedback,
        title: item.title,
        summary: item.summary,
        sourceDomain: item.sourceDomain,
      }));
    return buildInterestProfile(bundles, feedback, {
      blockedTopicKeys,
      customInterests,
      recommendationFeedback,
      favorites: favorites.map((item) => ({
        title: item.title,
        summary: item.summary,
        sourceDomain: item.sourceDomain,
      })),
    });
  }

  /**
   * 「为你发现」的数据准备：当前画像、候选、已读集合、屏蔽主题、家族权重。
   *
   * 首屏（getOverview）与续页（loadMoreFeed）都从这里取数，唯一区别是
   * `excludeExternalIds` —— 续页把已经露过面的条目整批排除，才可能给出新东西。
   */
  private async buildFeedInputs(
    now: number,
    excludeExternalIds?: ReadonlySet<string>,
  ): Promise<{
    stored: RecommendationRecord[];
    profile: Awaited<ReturnType<DiscoveryService['buildProfile']>>;
    recentHistory: Awaited<ReturnType<HistoryRepository['getRecentSince']>>;
    blockedList: string[];
    blockedSet: Set<string>;
    knownForRerank: Set<string>;
    affinity: Record<string, number>;
    excludeExternalIds?: ReadonlySet<string>;
  }> {
    const [blockedTopicKeys, stored, profile, affinity, recentHistory] = await Promise.all([
      this.settingsRepository.getValue<string[]>(DISCOVERY_BLOCKED_TOPICS_KEY, []),
      this.repository.listStoredRecommendations(),
      this.buildProfile(),
      this.affinityRepository.loadWeights(now).catch(() => ({})),
      this.historyRepository
        .getRecentSince(now - RANKING_PROFILE.history.knownWindowDays * 86_400_000, RANKING_PROFILE.history.recentScanCap)
        .catch(() => []),
    ]);
    const blockedList = cleanStringList(blockedTopicKeys, 50, 120);
    // 已读过滤：近半年看过的不再推。但本地采集的条目本来就是「用户看过的页面」，
    // 沿用这条规则会把它们整批滤掉，所以只解除它们自身 URL 的排除。
    const knownForRerank = new Set(recentHistory.map((record) => canonicalizeUrl(record.url)));
    for (const row of stored) {
      if (row.sourceType === 'local') knownForRerank.delete(canonicalizeUrl(row.url));
    }
    return {
      stored,
      profile,
      recentHistory,
      blockedList,
      blockedSet: new Set(blockedList),
      knownForRerank,
      affinity,
      excludeExternalIds,
    };
  }

  /**
   * 续页：用户愿意继续往下滑就继续给，直到确实没有「没露过面」的候选。
   * 这里不设总量上限——限制只能来自「没有新东西」，不能来自内部池子多大。
   */
  async loadMoreFeed(
    options: { excludeExternalIds?: string[]; limit?: number } = {},
  ): Promise<{
    items: RecommendationRecord[];
    exhausted: boolean;
    confidence: number;
    hotShare: number;
  }> {
    const now = Date.now();
    const limit = Math.max(1, Math.min(FEED_POOL_LIMIT, Math.round(options.limit ?? FEED_POOL_LIMIT)));
    const excluded = new Set((options.excludeExternalIds ?? []).filter(Boolean));
    const inputs = await this.buildFeedInputs(now, excluded);
    const composition = composeFeed({
      stored: inputs.stored,
      profile: inputs.profile,
      knownCanonicalUrls: inputs.knownForRerank,
      blockedTopicKeys: inputs.blockedSet,
      excludeExternalIds: excluded,
      familyAffinity: inputs.affinity,
      history: {
        pageCount: inputs.recentHistory.length,
        topicCount: inputs.profile.topicVectors.length,
        dwellMs: inputs.recentHistory.reduce((sum, record) => sum + (record.totalDwellMs ?? 0), 0),
      },
      now,
      poolLimit: limit,
      locale: this.contentLocale(),
    });
    return {
      items: composition.recommendations,
      exhausted: composition.recommendations.length === 0,
      confidence: composition.confidence,
      hotShare: composition.hotShare,
    };
  }

  /** 曝光回传：界面把真正进了视口的条目报回来，只为让「打开率」以后能算，不参与本次排序。 */
  async markShown(externalIds: string[]): Promise<number> {
    return this.repository.markRecommendationsShown(externalIds);
  }

  async getPreferences(): Promise<DiscoverPreferences> {
    await this.migrateLegacySearchEngine();
    const [
      hasPermission,
      enabled,
      autoDiscoveryEnabled,
      updateNotificationsEnabled,
      viewMode,
      defaultSearchEngine,
      followingDefaultInterval,
      blockedTopicKeys,
      customInterests,
    ] = await Promise.all([
      hasCrawlPermissions(),
      this.settingsRepository.getValue<boolean>(DISCOVERY_ENABLED_KEY, false),
      this.settingsRepository.getValue<boolean>(AUTO_DISCOVERY_ENABLED_KEY, true),
      this.settingsRepository.getValue<boolean>(UPDATE_NOTIFICATIONS_KEY, true),
      this.settingsRepository.getValue<DiscoverViewMode>(DISCOVER_VIEW_MODE_KEY, 'card'),
      this.settingsRepository.getValue<SearchEngineId>(DISCOVER_SEARCH_ENGINE_KEY, 'duckduckgo'),
      this.settingsRepository.getValue<number>(FOLLOWING_INTERVAL_KEY, DEFAULT_FOLLOWING_INTERVAL_MINUTES),
      this.settingsRepository.getValue<string[]>(DISCOVERY_BLOCKED_TOPICS_KEY, []),
      this.settingsRepository.getValue<string[]>(DISCOVERY_CUSTOM_INTERESTS_KEY, []),
    ]);
    return {
      discoveryEnabled: enabled,
      autoDiscoveryEnabled,
      updateNotificationsEnabled,
      viewMode: sanitizeViewMode(viewMode),
      defaultSearchEngine: sanitizeSearchEngine(defaultSearchEngine),
      followingDefaultInterval: clampInterval(followingDefaultInterval),
      blockedTopicKeys: cleanStringList(blockedTopicKeys, 50, 120),
      customInterests: cleanStringList(customInterests, 20, 40),
      hasPermission,
    };
  }

  async updatePreferences(patch: Partial<Omit<DiscoverPreferences, 'hasPermission'>>): Promise<DiscoverPreferences> {
    const wantsCrawl =
      patch.discoveryEnabled === true || patch.autoDiscoveryEnabled === true;
    if (wantsCrawl && !(await hasCrawlPermissions())) {
      throw new Error('开启前请先授权网站抓取权限。');
    }
    if (patch.discoveryEnabled !== undefined) {
      await this.settingsRepository.setValue(DISCOVERY_ENABLED_KEY, Boolean(patch.discoveryEnabled));
    }
    if (patch.autoDiscoveryEnabled !== undefined) {
      await this.settingsRepository.setValue(AUTO_DISCOVERY_ENABLED_KEY, Boolean(patch.autoDiscoveryEnabled));
    }
    if (patch.updateNotificationsEnabled !== undefined) {
      await this.settingsRepository.setValue(UPDATE_NOTIFICATIONS_KEY, Boolean(patch.updateNotificationsEnabled));
    }
    if (patch.viewMode !== undefined) {
      await this.settingsRepository.setValue(DISCOVER_VIEW_MODE_KEY, sanitizeViewMode(patch.viewMode));
    }
    if (patch.defaultSearchEngine !== undefined) {
      await this.settingsRepository.setValue(DISCOVER_SEARCH_ENGINE_KEY, sanitizeSearchEngine(patch.defaultSearchEngine));
    }
    if (patch.followingDefaultInterval !== undefined) {
      await this.settingsRepository.setValue(FOLLOWING_INTERVAL_KEY, clampInterval(patch.followingDefaultInterval));
    }
    if (patch.blockedTopicKeys !== undefined) {
      await this.settingsRepository.setValue(DISCOVERY_BLOCKED_TOPICS_KEY, cleanStringList(patch.blockedTopicKeys, 50, 120));
    }
    if (patch.customInterests !== undefined) {
      await this.settingsRepository.setValue(DISCOVERY_CUSTOM_INTERESTS_KEY, cleanStringList(patch.customInterests, 20, 40));
    }
    return this.getPreferences();
  }

  async setViewMode(mode: DiscoverViewMode): Promise<void> {
    await this.settingsRepository.setValue(DISCOVER_VIEW_MODE_KEY, sanitizeViewMode(mode));
  }

  async setFeedInterval(id: number, intervalMinutes: number): Promise<void> {
    const interval = clampInterval(intervalMinutes);
    await this.repository.updateFeed(id, {
      intervalMinutes: interval,
      scheduleMode: 'manual',
      effectiveIntervalMinutes: interval,
    });
  }

  async setFeedAutoInterval(id: number): Promise<void> {
    const feed = await this.repository.getFeed(id);
    if (!feed) return;
    await this.repository.updateFeed(id, {
      scheduleMode: 'auto',
      effectiveIntervalMinutes: getEffectiveIntervalMinutes(feed),
    });
  }

  async clearRecommendationCache(): Promise<void> {
    await this.repository.clearRecommendations();
  }

  /**
   * 把「收藏 / 点赞 / 点踩」折算成题材家族权重：
   * 收藏与点赞视为真读了（deep），点踩视为不合口味（shallow，7 天后自动回中性）。
   * 单条反馈不改标题级结论，只影响这一题材在后续排序里的轻微进退。
   */
  private async recordFamilySignal(externalId: string, signal: Consumption): Promise<void> {
    const row = await this.repository.getByExternalId(externalId).catch(() => undefined);
    if (!row?.family) return;
    await this.affinityRepository.record(row.family, signal).catch(() => undefined);
  }

  async setFavorite(
    item: Omit<FavoriteRecord, 'id' | 'savedAt'>,
    saved: boolean,
  ): Promise<FavoriteRecord | null> {
    const result = await this.repository.setFavorite(
      {
        externalId: item.externalId,
        url: item.url,
        title: item.title,
        summary: item.summary,
        sourceTitle: item.sourceTitle,
        sourceDomain: item.sourceDomain,
        publishedAt: item.publishedAt,
        sourceType: item.sourceType,
        ...(item.matchedTopicTitle ? { matchedTopicTitle: item.matchedTopicTitle } : {}),
        ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
        ...(item.hotPlatform ? { hotPlatform: item.hotPlatform } : {}),
        ...(typeof item.hotRank === 'number' ? { hotRank: item.hotRank } : {}),
      },
      saved,
    );
    if (saved) await this.recordFamilySignal(item.externalId, 'deep');
    return result;
  }

  async getOverview(): Promise<DiscoveryOverview> {
    const now = Date.now();
    await this.migrateLegacySearchEngine();
    const [
      hasPermission,
      enabled,
      viewMode,
      defaultSearchEngine,
      followingDefaultInterval,
      customInterests,
      feeds,
      favorites,
      lastAutoRefreshAt,
      latestUnreadUpdates,
      unreadUpdates,
    ] = await Promise.all([
      hasCrawlPermissions(),
      this.settingsRepository.getValue<boolean>(DISCOVERY_ENABLED_KEY, false),
      this.settingsRepository.getValue<DiscoverViewMode>(DISCOVER_VIEW_MODE_KEY, 'card'),
      this.settingsRepository.getValue<SearchEngineId>(DISCOVER_SEARCH_ENGINE_KEY, 'duckduckgo'),
      this.settingsRepository.getValue<number>(FOLLOWING_INTERVAL_KEY, DEFAULT_FOLLOWING_INTERVAL_MINUTES),
      this.settingsRepository.getValue<string[]>(DISCOVERY_CUSTOM_INTERESTS_KEY, []),
      this.repository.listFeeds(),
      this.repository.listFavorites(),
      this.settingsRepository.getValue<number>(LAST_AUTO_REFRESH_KEY, 0),
      this.repository.listPageUpdates(1, true),
      this.repository.countUnreadUpdates(),
    ]);

    // 数据准备与组装管线都走同一个入口：首屏与续页用的是同一套画像、过滤与参数，
    // 区别只有「要不要把上一批已经给过的条目排除掉」。
    const inputs = await this.buildFeedInputs(now);
    const composition = composeFeed({
      stored: inputs.stored,
      profile: inputs.profile,
      knownCanonicalUrls: inputs.knownForRerank,
      blockedTopicKeys: inputs.blockedSet,
      familyAffinity: inputs.affinity,
      history: {
        pageCount: inputs.recentHistory.length,
        topicCount: inputs.profile.topicVectors.length,
        dwellMs: inputs.recentHistory.reduce((sum, record) => sum + (record.totalDwellMs ?? 0), 0),
      },
      now,
      poolLimit: FEED_POOL_LIMIT,
      locale: this.contentLocale(),
    });
    const diverse = composition.recommendations;
    const normalized = composition.normalized;
    const stored = inputs.stored;
    const profile = inputs.profile;
    const recentHistory = inputs.recentHistory;
    const platformExplorations = buildPlatformExplorations(profile, buildPlatformUsageFromHistory(recentHistory));

    const todayStart = getLocalDayStart(now);
    const freshCutoff = now - RANKING_PROFILE.freshness.freshWindowHours * 3_600_000;
    let discoveredToday = 0;
    let latestDiscoveredAt = 0;
    for (const item of stored) {
      const discoveredAt = item.discoveredAt ?? item.fetchedAt;
      if (discoveredAt >= todayStart) discoveredToday += 1;
      if (discoveredAt > latestDiscoveredAt) latestDiscoveredAt = discoveredAt;
    }
    const featuredCount = diverse.filter((item) => item.score >= 60).length;
    const freshCount = normalized.filter((item) => {
      if (item.publishedAt > 0) return item.publishedAt >= freshCutoff;
      return (item.discoveredAt ?? item.fetchedAt) >= freshCutoff;
    }).length;

    const suggestedQueries: string[] = [];
    for (const q of profile.unresolvedQueries) {
      if (!suggestedQueries.includes(q.query) && suggestedQueries.length < 6) suggestedQueries.push(q.query);
    }
    for (const topic of profile.topicVectors) {
      const cleanTitle = topic.title.replace(/\s+/g, ' ').trim();
      if (cleanTitle && !suggestedQueries.includes(cleanTitle) && suggestedQueries.length < 6) suggestedQueries.push(cleanTitle);
    }

    return {
      hasPermission,
      enabled: enabled || hasPermission,
      feeds,
      recommendations: diverse,
      favorites,
      suggestedQueries,
      platformExplorations,
      lastAutoRefreshAt,
      stats: {
        discoveredToday,
        featuredCount,
        freshCount,
        unreadUpdates,
        totalStored: stored.length,
        latestDiscoveredAt,
      },
      latestUnreadUpdate: latestUnreadUpdates[0] ?? null,
      viewMode: sanitizeViewMode(viewMode),
      defaultSearchEngine: sanitizeSearchEngine(defaultSearchEngine),
      followingDefaultInterval: clampInterval(followingDefaultInterval),
      blockedTopicKeys: inputs.blockedList,
      customInterests: cleanStringList(customInterests, 20, 40),
      topInterests: profile.topicVectors.slice(0, 6).map((t) => ({
        key: t.key,
        title: t.title,
        confidence: t.confidence ?? 0.5,
        evidence: t.evidence ?? '根据近期浏览行为推测',
      })),
    };
  }

  /**
   * 内容语言：跟随浏览器界面语言。搜索源与热榜仍按中文供给，
   * 但分词/停用词/家族词典会切到对应语言，避免英文内容被中文规则切碎后整批滤空。
   */
  private contentLocale(): LocaleId {
    const nav = typeof navigator !== 'undefined' ? navigator.language : null;
    return resolveLocaleId(nav);
  }

  async setEnabled(enabled: boolean): Promise<void> {
    if (enabled && !(await hasCrawlPermissions())) {
      throw new Error('开启前请先授权网站抓取权限。');
    }
    await this.settingsRepository.setValue(DISCOVERY_ENABLED_KEY, enabled);
  }

  /**
   * 首次进入「为你发现」时的自动补内容：有权限、库里一条推荐都没有时，
   * 先按常看站点发现订阅源（一个都没有就用内置热门源兜底），再抓一轮内容。
   * 用户不需要先点「刷新发现」；失败后 10 分钟内不重复打网络。
   */
  async bootstrapIfEmpty(
    options: {
      ignoreCooldown?: boolean;
      onProgress?: (progress: DiscoveryRefreshProgress) => void;
    } = {},
  ): Promise<{ ran: boolean; feedsChecked: number; saved: number; feedCount: number }> {
    if (!(await hasCrawlPermissions())) return { ran: false, feedsChecked: 0, saved: 0, feedCount: 0 };
    const stored = await this.repository.listStoredRecommendations();
    if (stored.length > 0) return { ran: false, feedsChecked: 0, saved: 0, feedCount: 0 };
    const last = await this.settingsRepository.getValue<number>(LAST_BOOTSTRAP_KEY, 0);
    if (!options.ignoreCooldown && Date.now() - last < BOOTSTRAP_COOLDOWN_MS) {
      return { ran: false, feedsChecked: 0, saved: 0, feedCount: 0 };
    }
    await this.settingsRepository.setValue(LAST_BOOTSTRAP_KEY, Date.now());
    const feeds = await this.repository.listFeeds();
    try {
      const result = await this.refreshFeedsAndScore(8, {
        discoverSources: feeds.length === 0,
        onProgress: options.onProgress,
      });
      return { ran: true, feedsChecked: result.feedsChecked, saved: result.scoredSaved, feedCount: feeds.length };
    } catch {
      this.prefetchedFeeds.clear();
      return { ran: true, feedsChecked: 0, saved: 0, feedCount: feeds.length };
    }
  }

  async addCustomSource(rawUrl: string): Promise<FeedRecord[]> {
    const trimmed = rawUrl.trim();
    if (!isSupportedWebUrl(trimmed)) throw new Error('请输入有效的 http/https 订阅源或网站地址。');
    assertSafePublicHttpUrl(trimmed);
    if (!(await hasCrawlPermissions())) throw new Error('请先授权网站抓取权限。');
    const feeds = await discoverAndVerifyFeeds(trimmed);
    if (!feeds.length) {
      throw new Error('未能从该地址发现可用的 RSS/Atom 订阅源，请确认地址可访问且包含 RSS 链接。');
    }
    const saved: FeedRecord[] = [];
    const now = Date.now();
    for (const feed of feeds) {
      saved.push(
        await this.repository.upsertFeed({
          url: feed.url,
          siteUrl: new URL(trimmed).origin,
          title: feed.title || getDomainFromUrl(feed.url),
          domain: getDomainFromUrl(feed.url),
          sourceType: 'custom',
          enabled: true,
          intervalMinutes: DEFAULT_FEED_INTERVAL_MINUTES,
          lastFetchedAt: now,
          lastStatus: 'ok',
          lastError: '',
          itemCount: feed.items.length,
        }),
      );
    }
    return saved;
  }

  async toggleFeed(id: number, enabled: boolean): Promise<void> {
    await this.repository.updateFeed(id, { enabled });
  }

  async deleteFeed(id: number): Promise<void> {
    await this.repository.deleteFeed(id);
  }

  async discoverAutoFeeds(
    maxSites = 5,
    options: {
      concurrency?: number;
      fallbackToBuiltin?: boolean;
      persistTried?: boolean;
      triedMap?: Record<string, number>;
      profile?: InterestProfile;
      existingFeeds?: FeedRecord[];
    } = {},
  ): Promise<number> {
    const now = Date.now();
    const [profile, existingFeeds, triedMap, decisions, frequentDomains] = await Promise.all([
      options.profile ?? this.buildProfile(),
      options.existingFeeds ?? this.repository.listFeeds(),
      options.triedMap ??
        this.settingsRepository.getValue<Record<string, number>>(TRIED_DOMAINS_KEY, {}),
      this.getAutoSourceDecisions(),
      this.historyRepository
        .getFrequentDomains(now - AUTO_FOLLOW_WINDOW_MS, {
          limit: 12,
          minVisits: AUTO_FOLLOW_MIN_VISITS,
          minDwellMs: AUTO_FOLLOW_MIN_DWELL_MS,
        })
        .catch(() => []),
    ]);
    const coveredDomains = new Set(existingFeeds.map((f) => f.domain));

    // 主题画像提供长期兴趣权重；原始高频访问保证主题分析尚未重建时，常看站点也能被发现。
    const domainScores = new Map<string, number>();
    for (const [domain, score] of Object.entries(profile.preferredDomains)) {
      domainScores.set(domain, score);
    }
    for (const stat of frequentDomains) {
      const rawVisitScore = stat.visits / 10 + stat.dwellMs / 3_600_000;
      domainScores.set(
        stat.domain,
        (domainScores.get(stat.domain) ?? 0) + rawVisitScore,
      );
    }

    const candidateDomains = Array.from(domainScores.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([domain]) => domain)
      .filter((domain) => !isLowSignalFollowDomain(domain))
      .filter((domain) => decisions[domain]?.status !== 'dismissed')
      .filter((domain) => {
        if (coveredDomains.has(domain)) return false;
        const triedAt = triedMap[domain] ?? 0;
        return now - triedAt > 24 * 3_600_000;
      })
      .slice(0, maxSites);

    let added = 0;
    await mapWithConcurrency(candidateDomains, options.concurrency ?? 3, async (domain) => {
      triedMap[domain] = now;
      let verified: Awaited<ReturnType<typeof discoverAndVerifyFeeds>> = [];
      try {
        verified = await discoverAndVerifyFeeds(`https://${domain}/`, {
          timeoutMs: SOURCE_DISCOVERY_TIMEOUT_MS,
        });
      } catch {
        verified = [];
      }
      if (verified.length === 0) {
        try {
          verified = await discoverAndVerifyFeeds(`http://${domain}/`, {
            timeoutMs: SOURCE_DISCOVERY_TIMEOUT_MS,
          });
        } catch {
          verified = [];
        }
      }
      if (verified.length > 0) {
        const feed = verified[0]!;
        await this.repository.upsertFeed({
          url: feed.url,
          siteUrl: `https://${domain}/`,
          title: feed.title || domain,
          domain,
          sourceType: 'auto',
          enabled: true,
          intervalMinutes: DEFAULT_FEED_INTERVAL_MINUTES,
          lastFetchedAt: 0,
          lastStatus: 'never',
          lastError: '',
          itemCount: 0,
        });
        coveredDomains.add(domain);
        added += 1;
      }
    });

    if (
      existingFeeds.length === 0 &&
      added === 0 &&
      options.fallbackToBuiltin !== false
    ) {
      added += await this.seedDefaultFeeds(now, triedMap, profile);
    }

    if (options.persistTried !== false) {
      await this.settingsRepository.setValue(TRIED_DOMAINS_KEY, triedMap);
    }
    return added;
  }

  /** 首跑时，常看站点探测和内置来源种子并行；两者共用同一份已尝试域名记录。 */
  private async discoverFirstRunSources(now: number): Promise<number> {
    const [profile, existingFeeds, triedMap] = await Promise.all([
      this.buildProfile(),
      this.repository.listFeeds(),
      this.settingsRepository.getValue<Record<string, number>>(TRIED_DOMAINS_KEY, {}),
    ]);

    const shouldFetchBuiltins = existingFeeds.length === 0;
    const [autoAdded, builtinResults] = await Promise.all([
      this.discoverAutoFeeds(3, {
        concurrency: 3,
        fallbackToBuiltin: false,
        persistTried: false,
        triedMap,
        profile,
        existingFeeds,
      }),
      shouldFetchBuiltins
        ? this.fetchDefaultFeedCandidates(now, triedMap, profile, FIRST_RUN_BUILTIN_SOURCE_LIMIT)
        : Promise.resolve([]),
    ]);

    // 保留原策略：常看站点能找到源时，不把通用内置源也铺进来。
    const builtinAdded = autoAdded === 0
      ? await this.saveDefaultFeedCandidates(triedMap, builtinResults)
      : 0;

    await this.settingsRepository.setValue(TRIED_DOMAINS_KEY, triedMap);
    return autoAdded + builtinAdded;
  }

  private async seedDefaultFeeds(
    now: number,
    triedMap: Record<string, number>,
    profile: InterestProfile,
    limit = 10,
    concurrency = 6,
  ): Promise<number> {
    const results = await this.fetchDefaultFeedCandidates(now, triedMap, profile, limit, concurrency);
    return this.saveDefaultFeedCandidates(triedMap, results);
  }

  private async fetchDefaultFeedCandidates(
    now: number,
    triedMap: Record<string, number>,
    profile: InterestProfile,
    limit: number,
    concurrency = 6,
  ): Promise<Array<{ source: DefaultDiscoverySource; feed: FetchedFeed | null }>> {
    const decisions = await this.getAutoSourceDecisions();
    const fresh = DEFAULT_DISCOVERY_SOURCES.filter((source) => {
      const domain = getDomainFromUrl(source.url);
      if (decisions[domain]?.status === 'dismissed') return false;
      const triedAt = triedMap[source.url] ?? 0;
      return now - triedAt > DEFAULT_SOURCE_RETRY_MS;
    });
    // 按用户自己的兴趣画像挑源（关心的题材优先、题材家族尽量铺开），而不是所有人同一份清单。
    const candidates = selectSeedSources(profile, fresh, limit);
    return mapWithConcurrency(candidates, concurrency, async (source) => {
      try {
        const feed = await crawlFeed(source.url, { timeoutMs: FEED_FETCH_TIMEOUT_MS });
        return { source, feed };
      } catch {
        return { source, feed: null };
      }
    });
  }

  private async saveDefaultFeedCandidates(
    triedMap: Record<string, number>,
    results: ReadonlyArray<{ source: DefaultDiscoverySource; feed: FetchedFeed | null }>,
  ): Promise<number> {
    let added = 0;
    for (const { source, feed } of results) {
      triedMap[source.url] = Date.now();
      if (!feed) continue;
      this.prefetchedFeeds.set(source.url, feed);
      this.prefetchedFeeds.set(feed.url, feed);
      try {
        await this.repository.upsertFeed({
          url: feed.url,
          siteUrl: source.siteUrl,
          title: feed.title || source.title,
          domain: getDomainFromUrl(feed.url),
          sourceType: 'auto',
          enabled: true,
          intervalMinutes: DEFAULT_FEED_INTERVAL_MINUTES,
          // 已经抓到 RSS，但推荐条目要等本轮统一打分入库；仍标记为待抓取，避免被刷新间隔跳过。
          lastFetchedAt: 0,
          lastStatus: 'never',
          lastError: '',
          itemCount: 0,
        });
        added += 1;
      } catch {
        // 单个内置源入库失败不影响其他来源；后续自动刷新会按重试间隔再次尝试。
      }
    }
    return added;
  }

  private async buildKnownCanonicalSet(): Promise<Set<string>> {
    const since = Date.now() - 180 * 86_400_000;
    const records = await this.historyRepository.getRecentSince(since, 30_000);
    const set = new Set<string>();
    for (const record of records) set.add(canonicalizeUrl(record.url));
    return set;
  }

  // 串行化所有订阅源刷新，避免后台定时与手动触发并发时互相覆盖推荐缓存（fetchedAll 全量替换语义）。
  private refreshQueue: Promise<unknown> = Promise.resolve();

  refreshFeedsAndScore(
    maxFeeds = 10,
    options: DiscoveryRefreshOptions = {},
  ): Promise<{ feedsChecked: number; feedsFailed: number; scoredSaved: number; discoveredSources: number }> {
    const run = this.refreshQueue
      .then(() => this.doRefreshFeedsAndScore(maxFeeds, options))
      .finally(() => this.prefetchedFeeds.clear());
    this.refreshQueue = run.catch(() => undefined);
    return run;
  }

  private async doRefreshFeedsAndScore(
    maxFeeds: number,
    options: DiscoveryRefreshOptions,
  ): Promise<{ feedsChecked: number; feedsFailed: number; scoredSaved: number; discoveredSources: number }> {
    if (!(await hasCrawlPermissions())) {
      throw new Error('请先授权网站抓取权限，才能抓取订阅源与公开网页。');
    }
    this.prefetchedFeeds.clear();

    const now = Date.now();
    let discoveredCount = 0;
    if (options.discoverSources) {
      const autoDiscoveryEnabled = await this.settingsRepository.getValue<boolean>(AUTO_DISCOVERY_ENABLED_KEY, true);
      if (autoDiscoveryEnabled) {
        options.onProgress?.({ stage: 'sources', done: 0, total: 0 });
        discoveredCount = await this.discoverFirstRunSources(now);
      }
    }

    const enabledFeeds = (await this.repository.listFeeds()).filter((f) => f.enabled);
    enabledFeeds.sort((a, b) => a.lastFetchedAt - b.lastFetchedAt);
    const eligibleFeeds =
      options.force === false
        ? enabledFeeds.filter((feed) => {
            const effectiveInterval = getEffectiveIntervalMinutes(feed, DEFAULT_FEED_INTERVAL_MINUTES);
            const delayMinutes =
              feed.lastStatus === 'error'
                ? getFailureBackoffMinutes(feed.failureCount ?? 0, feed.lastError, effectiveInterval)
                : effectiveInterval;
            return now - feed.lastFetchedAt >= delayMinutes * 60_000;
          })
        : enabledFeeds;
    const targetFeeds = eligibleFeeds.slice(0, maxFeeds);
    if (options.force === false && targetFeeds.length === 0) {
      this.prefetchedFeeds.clear();
      await this.settingsRepository.setValue(LAST_AUTO_REFRESH_KEY, now);
      return { feedsChecked: 0, feedsFailed: 0, scoredSaved: 0, discoveredSources: discoveredCount };
    }
    const candidates: Array<RawCandidateItem & { feedId?: number }> = [];
    const succeededFeedIds = new Set<number>();
    let feedsFailed = 0;
    options.onProgress?.({ stage: 'articles', done: 0, total: targetFeeds.length });
    for (let i = 0; i < targetFeeds.length; i += 6) {
      const batch = targetFeeds.slice(i, i + 6);
      const results = await Promise.all(batch.map((feed) => this.fetchAndRecordFeed(feed)));
      for (let j = 0; j < batch.length; j += 1) {
        const feedId = batch[j]!.id;
        const result = results[j]!;
        if (result.ok) {
          if (feedId !== undefined) succeededFeedIds.add(feedId);
          candidates.push(...result.items.map((item) => ({ ...item, ...(feedId !== undefined ? { feedId } : {}) })));
        } else {
          feedsFailed += 1;
        }
      }
      options.onProgress?.({
        stage: 'articles',
        done: Math.min(i + batch.length, targetFeeds.length),
        total: targetFeeds.length,
      });
    }

    options.onProgress?.({ stage: 'ranking', done: 0, total: 0 });
    const profile = await this.buildProfile();
    const knownUrls = await this.buildKnownCanonicalSet();
    const scored = scoreCandidates(candidates, profile, knownUrls, now, this.contentLocale());

    // 两类新输入都只贡献候选，不改变存储管线：热点走配额、本地走「没读完」复用。
    const stats = await this.getProfileStats();
    const [hotResult, localScored] = await Promise.all([
      HOT_ENABLED
        ? this.hotSource.collect(profile, stats).catch(() => ({
            candidates: [] as ScoredCandidate[],
            confidence: 0,
            share: 0,
            notes: ['热榜取数整体失败'],
          }))
        : Promise.resolve({ candidates: [] as ScoredCandidate[], confidence: 0, share: 0, notes: [] as string[] }),
      LOCAL_ENABLED
        ? this.exposureSource.listLocalCandidates(profile, 12, now).catch(() => [] as ScoredCandidate[])
        : Promise.resolve([] as ScoredCandidate[]),
    ]);
    const merged = interleaveFeed(
      [...localScored, ...scored].sort((a, b) => b.score - a.score),
      hotResult.candidates,
      hotResult.share,
      { platformOf: (item) => item.hotPlatform },
    );

    // 只按“本次成功抓取的源”清理失效条目：某个源暂时失败或本次未轮到时，保留它的既有候选，
    // 防止一次网络抖动或空批次把已有推荐整批清空。
    const existing = await this.repository.listStoredRecommendations();
    const keepExternalIds = new Set(merged.map((s) => s.externalId));
    for (const row of existing) {
      if (row.feedId === undefined || !succeededFeedIds.has(row.feedId)) keepExternalIds.add(row.externalId);
    }
    await this.repository.mergeScoredRecommendations(merged, keepExternalIds);
    await this.settingsRepository.setValue(LAST_AUTO_REFRESH_KEY, Date.now());

    return { feedsChecked: targetFeeds.length, feedsFailed, scoredSaved: merged.length, discoveredSources: discoveredCount };
  }

  private async fetchAndRecordFeed(feed: FeedRecord): Promise<{ ok: boolean; items: RawCandidateItem[] }> {
    try {
      const cachedFeed = this.prefetchedFeeds.get(feed.url);
      const fetched = cachedFeed ?? (await crawlFeed(feed.url, { timeoutMs: FEED_FETCH_TIMEOUT_MS }));
      this.prefetchedFeeds.delete(feed.url);
      const now = Date.now();
      const externalIds = fetched.items.map((item) => makeExternalId(item.url));
      const existingCount = await this.repository.countExistingRecommendations(externalIds);
      const newItemCount = Math.max(0, fetched.items.length - existingCount);
      const hasNewItems = newItemCount > 0;
      const unchangedFetchCount = hasNewItems ? 0 : (feed.unchangedCheckCount ?? 0) + 1;

      let recentWindowStartAt = feed.recentWindowStartAt;
      let recentChangeCount = feed.recentChangeCount ?? 0;
      if (hasNewItems) {
        const previousWindowStart = recentWindowStartAt;
        recentWindowStartAt = nextRecentWindowStart(previousWindowStart, now);
        recentChangeCount = (recentWindowStartAt === previousWindowStart ? recentChangeCount : 0) + 1;
      }

      const effectiveIntervalMinutes = getAdaptiveIntervalMinutes({
        mode: feed.scheduleMode,
        baseIntervalMinutes: feed.intervalMinutes,
        effectiveIntervalMinutes: feed.effectiveIntervalMinutes,
        unchangedCheckCount: unchangedFetchCount,
        recentChangeCount,
        lastActivityAt: hasNewItems ? now : feed.lastNewItemAt ?? feed.createdAt,
        createdAt: feed.createdAt,
        now,
        hasUpdate: hasNewItems,
      });

      await this.repository.updateFeed(feed.id!, {
        title: fetched.title || feed.title,
        lastFetchedAt: now,
        lastStatus: 'ok',
        lastError: '',
        itemCount: fetched.items.length,
        failureCount: 0,
        unchangedCheckCount: unchangedFetchCount,
        recentChangeCount,
        recentWindowStartAt,
        effectiveIntervalMinutes,
        ...(hasNewItems ? { lastNewItemAt: now } : {}),
      });
      const items: RawCandidateItem[] = fetched.items.map((item) => ({
        externalId: makeExternalId(item.url),
        url: item.url,
        title: item.title,
        summary: item.summary,
        sourceTitle: fetched.title || feed.title,
        sourceDomain: getDomainFromUrl(item.url),
        publishedAt: item.publishedAt,
        sourceType: 'rss',
        ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
      }));
      return { ok: true, items };
    } catch (err) {
      const failureCount = (feed.failureCount ?? 0) + 1;
      await this.repository.updateFeed(feed.id!, {
        lastFetchedAt: Date.now(),
        lastStatus: 'error',
        lastError: err instanceof Error ? err.message : String(err),
        failureCount,
      });
      return { ok: false, items: [] };
    }
  }

  async runScheduledRefresh(): Promise<boolean> {
    if (!(await hasCrawlPermissions())) return false;
    // 抓取授权即视为开启：界面不再提供单独的推荐/后台更新开关，避免出现“关了就没功能”的纠结选择。
    const autoDiscoveryEnabled = await this.settingsRepository.getValue<boolean>(AUTO_DISCOVERY_ENABLED_KEY, true);
    if (!autoDiscoveryEnabled) return false;
    const lastAuto = await this.settingsRepository.getValue<number>(LAST_AUTO_REFRESH_KEY, 0);
    if (Date.now() - lastAuto < AUTO_REFRESH_INTERVAL_MS) return false;

    try {
      // 已有订阅源时也要继续发现新的高频域名；具体域名的 24 小时重试退避仍由 discoverAutoFeeds 控制。
      await this.refreshFeedsAndScore(4, { discoverSources: true, force: false });
      notifyDataChanged('discovery');
      return true;
    } catch {
      await this.settingsRepository.setValue(LAST_AUTO_REFRESH_KEY, Date.now());
      return false;
    }
  }

  async runConfirmedSearch(
    queries: string[],
    engine: SearchEngineId,
  ): Promise<{ saved: number; messages: string[] }> {
    if (!(await hasCrawlPermissions())) throw new Error('请先授权网站抓取权限。');
    const cleanQueries = Array.from(new Set(queries.map((q) => q.trim()).filter(Boolean))).slice(0, 4);
    if (!cleanQueries.length) throw new Error('请至少选择一个要搜索的推断检索词。');

    const profile = await this.buildProfile();
    const knownUrls = await this.buildKnownCanonicalSet();
    const candidates: RawCandidateItem[] = [];
    const messages: string[] = [];
    const engineOrder = getSearchEngineFallbackOrder(engine);
    const unavailableEngines = new Set<SearchEngineId>();

    for (const query of cleanQueries) {
      const attempts: SearchAttempt[] = [];
      let successful: SearchAttempt | null = null;

      for (const candidateEngine of engineOrder) {
        if (unavailableEngines.has(candidateEngine)) continue;

        try {
          const outcome = await crawlWebSearch(query, candidateEngine);
          attempts.push({ engine: candidateEngine, outcome });
          if (outcome.items.length > 0) {
            successful = { engine: candidateEngine, outcome };
            break;
          }
          if (outcome.blocked) unavailableEngines.add(candidateEngine);
          if (!outcome.retryable) break;
        } catch (err) {
          const errorMessage = err instanceof Error ? err.message : String(err);
          attempts.push({ engine: candidateEngine, error: errorMessage });
          if (isTransientSearchError(err)) unavailableEngines.add(candidateEngine);
        }
      }

      if (!successful) {
        messages.push(formatFailedSearchMessage(query, attempts));
        continue;
      }

      messages.push(formatSuccessfulSearchMessage(query, attempts, successful));
      for (const item of successful.outcome?.items ?? []) {
        candidates.push({
          externalId: makeExternalId(item.url),
          url: item.url,
          title: item.title,
          summary: item.summary,
          sourceTitle: `${getSearchEngineLabel(successful.engine)} 公开搜索`,
          sourceDomain: getDomainFromUrl(item.url),
          publishedAt: item.publishedAt,
          sourceType: 'search',
        });
      }
    }

    const scored = scoreCandidates(candidates, profile, knownUrls, Date.now(), this.contentLocale());
    await this.repository.mergeScoredRecommendations(scored);
    return { saved: scored.length, messages };
  }

  async runPlatformExplorationSearch(
    platformId: PlatformExplorationId,
    query: string,
  ): Promise<{ saved: number; messages: string[] }> {
    const platform = getExplorationPlatform(platformId);
    if (!platform) throw new Error('未知的探索平台。');
    const cleanQuery = query.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!cleanQuery) throw new Error('请选择一个兴趣关键词。');
    const engine = await this.getSearchEngine();
    return this.runConfirmedSearch([`site:${platform.primaryDomain} ${cleanQuery}`], engine);
  }

  async setRecommendationFeedback(externalId: string, value: 'up' | 'down' | null): Promise<void> {
    await this.repository.setRecommendationFeedback(externalId, value);
    if (value === 'up') await this.recordFamilySignal(externalId, 'deep');
    else if (value === 'down') await this.recordFamilySignal(externalId, 'shallow');
  }

  async getEnabledSetting(): Promise<boolean> {
    return this.settingsRepository.getValue<boolean>(DISCOVERY_ENABLED_KEY, false);
  }

  async getAutoDiscoveryEnabled(): Promise<boolean> {
    return this.settingsRepository.getValue<boolean>(AUTO_DISCOVERY_ENABLED_KEY, true);
  }

  async getAutoSourceDecisions(): Promise<Record<string, AutoSourceDomainDecision>> {
    const raw = await this.settingsRepository.getValue<unknown>(AUTO_SOURCE_DECISIONS_KEY, {});
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const result: Record<string, AutoSourceDomainDecision> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!key || !value || typeof value !== 'object') continue;
      const decision = value as Partial<AutoSourceDomainDecision>;
      if (
        decision.status !== 'added' &&
        decision.status !== 'failed' &&
        decision.status !== 'dismissed'
      ) {
        continue;
      }
      result[key.toLowerCase()] = {
        domain: key.toLowerCase(),
        status: decision.status,
        at: Number.isFinite(decision.at) ? Number(decision.at) : Date.now(),
        ...(typeof decision.url === 'string' ? { url: decision.url } : {}),
        ...(decision.kind === 'feed' || decision.kind === 'page' ? { kind: decision.kind } : {}),
        ...(Number.isFinite(decision.nextAttemptAt)
          ? { nextAttemptAt: Number(decision.nextAttemptAt) }
          : {}),
        ...(decision.manual === true ? { manual: true } : {}),
      };
    }
    return result;
  }

  async recordAutoSourceDecision(
    domain: string,
    patch: Pick<AutoSourceDomainDecision, 'status'> &
      Partial<Omit<AutoSourceDomainDecision, 'domain' | 'at' | 'status'>>,
  ): Promise<void> {
    const normalized = domain.trim().toLowerCase().replace(/\.$/, '');
    if (!normalized) return;
    const decisions = await this.getAutoSourceDecisions();
    const nextDecision: AutoSourceDomainDecision = {
      ...decisions[normalized],
      domain: normalized,
      at: Date.now(),
      ...patch,
    };
    if (patch.status === 'added' || patch.status === 'dismissed') {
      delete nextDecision.nextAttemptAt;
    }
    decisions[normalized] = nextDecision;
    await this.settingsRepository.setValue(AUTO_SOURCE_DECISIONS_KEY, decisions);
  }

  async dismissAutoSource(domain: string, kind?: AutoSourceDomainDecision['kind']): Promise<void> {
    await this.recordAutoSourceDecision(domain, { status: 'dismissed', ...(kind ? { kind } : {}) });
  }

  async clearAutoSourceDecision(domain: string): Promise<void> {
    const normalized = domain.trim().toLowerCase().replace(/\.$/, '');
    if (!normalized) return;
    const decisions = await this.getAutoSourceDecisions();
    if (!decisions[normalized]) return;
    delete decisions[normalized];
    await this.settingsRepository.setValue(AUTO_SOURCE_DECISIONS_KEY, decisions);
  }

  async getRecommendationCount(): Promise<number> {
    return this.repository.countActiveRecommendations();
  }
}

export const discoveryService = new DiscoveryService(database);
