import type {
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
  interleaveByCategory,
  makeExternalId,
  rerankStoredCandidates,
  resolvePerDomainCap,
  scoreCandidates,
  selectDiverseRecommendations,
  type RawCandidateItem,
  type ScoredCandidate,
} from '../analysis/discoveryScoring';
import { canonicalizeUrl } from '../analysis/canonical';
import {
  crawlWebSearch,
  discoverAndVerifyFeeds,
  crawlFeed,
  isTransientSearchError,
  type WebSearchOutcome,
} from '../collectors/webCrawler';
import { hasCrawlPermissions } from './permissionService';
import { HotSourceService } from './hotSourceService';
import { ExposureService } from './exposureService';
import { AffinityRepository } from '../database/affinityRepository';
import { interleaveFeed } from '../analysis/feedInterleave';
import { computeProfileConfidence, resolveHotShare, type ProfileConfidenceStats } from '../analysis/profileConfidence';
import type { Consumption } from '../analysis/consumption';
import {
  AUTO_DISCOVERY_ENABLED_KEY,
  AUTO_REFRESH_INTERVAL_MS,
  DEFAULT_DISCOVERY_SOURCES,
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
/** 推荐池深度：够翻三四批，又不至于把低频内容也塞进来。 */
const FEED_POOL_LIMIT = 60;
/** 单域名上限：源多时压住同站灌屏，源少时按域名数自动放宽（见 perDomainCap）。 */
const FEED_MAX_PER_DOMAIN = 4;
/** 单域名放宽的硬顶：再少源也不让同一个站铺满整条信息流。 */
const FEED_MAX_PER_DOMAIN_CEIL = 12;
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
      blockedTopicKeys,
      customInterests,
      feeds,
      stored,
      favorites,
      profile,
      lastAutoRefreshAt,
      latestUnreadUpdates,
      unreadUpdates,
    ] = await Promise.all([
      hasCrawlPermissions(),
      this.settingsRepository.getValue<boolean>(DISCOVERY_ENABLED_KEY, false),
      this.settingsRepository.getValue<DiscoverViewMode>(DISCOVER_VIEW_MODE_KEY, 'card'),
      this.settingsRepository.getValue<SearchEngineId>(DISCOVER_SEARCH_ENGINE_KEY, 'duckduckgo'),
      this.settingsRepository.getValue<number>(FOLLOWING_INTERVAL_KEY, DEFAULT_FOLLOWING_INTERVAL_MINUTES),
      this.settingsRepository.getValue<string[]>(DISCOVERY_BLOCKED_TOPICS_KEY, []),
      this.settingsRepository.getValue<string[]>(DISCOVERY_CUSTOM_INTERESTS_KEY, []),
      this.repository.listFeeds(),
      this.repository.listStoredRecommendations(),
      this.repository.listFavorites(),
      this.buildProfile(),
      this.settingsRepository.getValue<number>(LAST_AUTO_REFRESH_KEY, 0),
      this.repository.listPageUpdates(1, true),
      this.repository.countUnreadUpdates(),
    ]);

    const cleanBlocked = cleanStringList(blockedTopicKeys, 50, 120);
    const blockedSet = new Set(cleanBlocked);

    // 关键改进：每次读取都用当前兴趣画像与负反馈混合重排缓存候选，
    // 使点赞、点踩、屏蔽主题、新增自定义兴趣立即改变已有推荐排序，而不是等到下次联网抓取。
    const recentHistory = await this.historyRepository
      .getRecentSince(now - 180 * 86_400_000, 30_000)
      .catch(() => []);
    const knownUrls = new Set(recentHistory.map((record) => canonicalizeUrl(record.url)));
    const platformExplorations = buildPlatformExplorations(profile, buildPlatformUsageFromHistory(recentHistory));
    // 本地采集的条目本来就是「用户看过的页面」，沿用已读过滤会把它们整批滤掉；
    // 这里只解除它们自身 URL 的排除，其余规则（反馈、屏蔽、去重）保持不变。
    const knownForRerank = new Set(knownUrls);
    for (const row of stored) {
      if (row.sourceType === 'local') knownForRerank.delete(canonicalizeUrl(row.url));
    }
    const affinity = await this.affinityRepository.loadWeights(now).catch(() => ({}));
    const reranked = rerankStoredCandidates(stored, profile, knownForRerank, now, affinity);
    const normalized = reranked.filter(
      (item) =>
        item.feedback !== 'down' &&
        !(item.topicKey && blockedSet.has(item.topicKey)),
    );
    // 热点与主池分开池化：热点占比由画像置信度决定，若混在一起按分数排序，
    // 相关性会自然主导一切，配额就只剩一句声明。
    const mainCandidates = normalized.filter((item) => item.sourceType !== 'hot');
    const hotCandidates = normalized.filter((item) => item.sourceType === 'hot');
    // 池子放深（60 条候选），单域名额度按可用域名数自动摊：源少时单个源多给几条，
    // 源多时自动收紧，避免某个站把整条信息流刷满。前端滚动即续，不询问用户“看多少条”。
    const domainCount = new Set(
      mainCandidates.map((item) => item.sourceDomain?.toLowerCase() ?? ''),
    ).size;
    const perDomainCap = resolvePerDomainCap(
      domainCount,
      FEED_POOL_LIMIT,
      FEED_MAX_PER_DOMAIN,
      FEED_MAX_PER_DOMAIN_CEIL,
    );
    const diverseMain = interleaveByCategory(
      selectDiverseRecommendations(mainCandidates, FEED_POOL_LIMIT, 0.78, perDomainCap),
      // 按“来源站点”轮转：不同站点代表不同题材，首屏就不会被同一家灌满。
      (item) => item.sourceDomain || item.sourceTitle || 'unknown',
    );
    // 热点占比随画像置信度走：库空时五成，画像成立后退回探索位，但保留一成下限。
    const hotShare = resolveHotShare(
      computeProfileConfidence(profile, {
        pageCount: recentHistory.length,
        topicCount: profile.topicVectors.length,
        dwellMs: recentHistory.reduce((sum, record) => sum + (record.totalDwellMs ?? 0), 0),
      }),
    );
    const hotBudget = Math.max(1, Math.round(FEED_POOL_LIMIT * hotShare));
    const hotPick = selectDiverseRecommendations(hotCandidates, hotBudget, 0.78, 6);
    const diverse = interleaveFeed(diverseMain, hotPick, hotShare, {
      platformOf: (item) => item.hotPlatform,
    });

    const todayStart = getLocalDayStart(now);
    const freshCutoff = now - 48 * 3_600_000;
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
      blockedTopicKeys: cleanBlocked,
      customInterests: cleanStringList(customInterests, 20, 40),
      topInterests: profile.topicVectors.slice(0, 6).map((t) => ({
        key: t.key,
        title: t.title,
        confidence: t.confidence ?? 0.5,
        evidence: t.evidence ?? '根据近期浏览行为推测',
      })),
    };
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
    options: { ignoreCooldown?: boolean } = {},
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
      const result = await this.refreshFeedsAndScore(8, { discoverSources: feeds.length === 0 });
      return { ran: true, feedsChecked: result.feedsChecked, saved: result.scoredSaved, feedCount: feeds.length };
    } catch {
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

  async discoverAutoFeeds(maxSites = 5): Promise<number> {
    const profile = await this.buildProfile();
    const existingFeeds = await this.repository.listFeeds();
    const coveredDomains = new Set(existingFeeds.map((f) => f.domain));
    const triedMap = await this.settingsRepository.getValue<Record<string, number>>(TRIED_DOMAINS_KEY, {});
    const now = Date.now();

    const candidateDomains = Object.entries(profile.preferredDomains)
      .sort((a, b) => b[1] - a[1])
      .map(([domain]) => domain)
      .filter((domain) => !LOW_FEED_DOMAIN_PATTERN.test(domain))
      .filter((domain) => !isKnownNoFeedPlatformDomain(domain))
      .filter((domain) => {
        if (coveredDomains.has(domain)) return false;
        const triedAt = triedMap[domain] ?? 0;
        return now - triedAt > 24 * 3_600_000;
      })
      .slice(0, maxSites);

    let added = 0;
    for (const domain of candidateDomains) {
      triedMap[domain] = now;
      let verified: Awaited<ReturnType<typeof discoverAndVerifyFeeds>> = [];
      try {
        verified = await discoverAndVerifyFeeds(`https://${domain}/`);
      } catch {
        verified = [];
      }
      if (verified.length === 0) {
        try {
          verified = await discoverAndVerifyFeeds(`http://${domain}/`);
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
    }

    if (existingFeeds.length === 0 && added === 0) {
      added += await this.seedDefaultFeeds(now, triedMap, profile);
    }

    await this.settingsRepository.setValue(TRIED_DOMAINS_KEY, triedMap);
    return added;
  }

  private async seedDefaultFeeds(now: number, triedMap: Record<string, number>, profile: InterestProfile): Promise<number> {
    const fresh = DEFAULT_DISCOVERY_SOURCES.filter((source) => {
      const triedAt = triedMap[source.url] ?? 0;
      return now - triedAt > DEFAULT_SOURCE_RETRY_MS;
    });
    // 按用户自己的兴趣画像挑源（关心的题材优先、题材家族尽量铺开），而不是所有人同一份清单。
    const candidates = selectSeedSources(profile, fresh, 10);
    let added = 0;
    for (let i = 0; i < candidates.length; i += 4) {
      const batch = candidates.slice(i, i + 4);
      const outcomes = await Promise.all(
        batch.map(async (source) => {
          triedMap[source.url] = now;
          try {
            return { source, feed: await crawlFeed(source.url) };
          } catch {
            return null;
          }
        }),
      );
      for (const outcome of outcomes) {
        if (!outcome) continue;
        const { source, feed } = outcome;
        await this.repository.upsertFeed({
          url: feed.url,
          siteUrl: source.siteUrl,
          title: feed.title || source.title,
          domain: getDomainFromUrl(feed.url),
          sourceType: 'auto',
          enabled: true,
          intervalMinutes: DEFAULT_FEED_INTERVAL_MINUTES,
          lastFetchedAt: 0,
          lastStatus: 'never',
          lastError: '',
          itemCount: 0,
        });
        added += 1;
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
    options: { discoverSources?: boolean; force?: boolean } = {},
  ): Promise<{ feedsChecked: number; feedsFailed: number; scoredSaved: number; discoveredSources: number }> {
    const run = this.refreshQueue.then(() => this.doRefreshFeedsAndScore(maxFeeds, options));
    this.refreshQueue = run.catch(() => undefined);
    return run;
  }

  private async doRefreshFeedsAndScore(
    maxFeeds: number,
    options: { discoverSources?: boolean; force?: boolean },
  ): Promise<{ feedsChecked: number; feedsFailed: number; scoredSaved: number; discoveredSources: number }> {
    if (!(await hasCrawlPermissions())) {
      throw new Error('请先授权网站抓取权限，才能抓取订阅源与公开网页。');
    }

    let discoveredCount = 0;
    if (options.discoverSources) {
      const autoDiscoveryEnabled = await this.settingsRepository.getValue<boolean>(AUTO_DISCOVERY_ENABLED_KEY, true);
      if (autoDiscoveryEnabled) discoveredCount = await this.discoverAutoFeeds(5);
    }

    const now = Date.now();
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
      await this.settingsRepository.setValue(LAST_AUTO_REFRESH_KEY, now);
      return { feedsChecked: 0, feedsFailed: 0, scoredSaved: 0, discoveredSources: discoveredCount };
    }
    const candidates: Array<RawCandidateItem & { feedId?: number }> = [];
    const succeededFeedIds = new Set<number>();
    let feedsFailed = 0;
    for (let i = 0; i < targetFeeds.length; i += 4) {
      const batch = targetFeeds.slice(i, i + 4);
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
    }

    const profile = await this.buildProfile();
    const knownUrls = await this.buildKnownCanonicalSet();
    const scored = scoreCandidates(candidates, profile, knownUrls, now);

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
      const fetched = await crawlFeed(feed.url);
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

    const feeds = await this.repository.listFeeds();
    try {
      await this.refreshFeedsAndScore(4, { discoverSources: feeds.length === 0, force: false });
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

    const scored = scoreCandidates(candidates, profile, knownUrls, Date.now());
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

  async getRecommendationCount(): Promise<number> {
    return this.repository.countActiveRecommendations();
  }
}

export const discoveryService = new DiscoveryService(database);
