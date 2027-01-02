import type {
  AutoFollowResult,
  FeedRecord,
  FollowItemKind,
  FollowingAddResult,
  FollowingItem,
  FollowingOverview,
  TrackedPageRecord,
  TrackedPageSourceType,
} from '../types';
import { DiscoveryRepository } from '../database/discoveryRepository';
import { HistoryRepository, type DomainVisitStats } from '../database/historyRepository';
import { SettingsRepository } from '../database/settingsRepository';
import { database, type WebMemoryDatabase } from '../database/db';
import { TrackingService, type TrackChangeNotifier } from './trackingService';
import { DiscoveryService, isLowSignalFollowDomain } from './discoveryService';
import { hasCrawlPermissions } from './permissionService';
import { crawlFeed, discoverAndVerifyFeeds, type FetchedFeed } from '../collectors/webCrawler';
import {
  AUTO_FOLLOW_FAILURE_RETRY_MS,
  AUTO_FOLLOW_LAST_RUN_KEY,
  AUTO_FOLLOW_MAX_DOMAINS,
  AUTO_FOLLOW_MIN_DWELL_MS,
  AUTO_FOLLOW_MIN_VISITS,
  AUTO_FOLLOW_RUN_INTERVAL_MS,
  AUTO_FOLLOW_WINDOW_MS,
  DEFAULT_FEED_INTERVAL_MINUTES,
  DEFAULT_FOLLOWING_INTERVAL_MINUTES,
  FOLLOWING_INTERVAL_KEY,
} from './discoverConfig';
import { getDomainFromUrl, isSupportedWebUrl } from '../utils/url';
import { assertSafePublicHttpUrl } from '../utils/urlSafety';
import {
  DEFAULT_POLL_INTERVAL_MINUTES,
  getEffectiveIntervalMinutes,
  getFailureBackoffMinutes,
  getScheduleMode,
} from '../utils/schedule';

const GITHUB_RESERVED_OWNERS = new Set([
  'about', 'apps', 'codespaces', 'collections', 'contact', 'copilot', 'customer-stories', 'enterprise', 'events',
  'explore', 'features', 'join', 'login', 'marketplace', 'new', 'notifications', 'orgs', 'organizations', 'pricing',
  'readme', 'search', 'security', 'settings', 'signup', 'site', 'sponsors', 'topics', 'trending', 'users',
]);

const SECTION_PATH_PATTERN = /^\/(blog|news|articles|posts|updates|changelog|releases|notes|writing|column|columns|category|topics|tags|tech|essays|archive|archives)\/?$/i;

const FEED_PATH_PATTERN = /\.(xml|rss|atom)(\?|$)/i;
const FEED_ENDPOINT_PATTERN = /\/(feed|rss|atom|feed\.xml|rss\.xml|atom\.xml|index\.xml|rss2\.xml)\/?$/i;

export interface ResolvedGitHubFeed {
  feedUrl: string;
  siteUrl: string;
  suggestedTitle: string;
}

export function resolveGitHubFeed(rawUrl: string): ResolvedGitHubFeed | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.hostname !== 'github.com' && parsed.hostname !== 'www.github.com') return null;
  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) return null;
  const owner = segments[0]!;
  const repo = segments[1]!.replace(/\.git$/i, '');
  if (!owner || !repo || GITHUB_RESERVED_OWNERS.has(owner.toLowerCase())) return null;
  if (segments.length === 2) {
    return {
      feedUrl: `https://github.com/${owner}/${repo}/releases.atom`,
      siteUrl: `https://github.com/${owner}/${repo}`,
      suggestedTitle: `${owner}/${repo} Releases`,
    };
  }
  if (segments.length === 3 && segments[2] === 'releases') {
    return {
      feedUrl: `https://github.com/${owner}/${repo}/releases.atom`,
      siteUrl: `https://github.com/${owner}/${repo}`,
      suggestedTitle: `${owner}/${repo} Releases`,
    };
  }
  if (segments.length === 3 && segments[2] === 'releases.atom') {
    return {
      feedUrl: `https://github.com/${owner}/${repo}/releases.atom`,
      siteUrl: `https://github.com/${owner}/${repo}`,
      suggestedTitle: `${owner}/${repo} Releases`,
    };
  }
  return null;
}

export function getFeedSourceLabel(url: string): string {
  if (resolveGitHubFeed(url)) return 'GitHub Release';
  return 'RSS 订阅';
}

function isFeedLikeUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const path = parsed.pathname || '/';
  return FEED_PATH_PATTERN.test(path) || FEED_ENDPOINT_PATTERN.test(path);
}

function isSectionLikeUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const path = parsed.pathname || '/';
  if (path === '/' || path === '') return true;
  return SECTION_PATH_PATTERN.test(path);
}

function cleanFollowUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    url.hash = '';
    return url.toString();
  } catch {
    return rawUrl;
  }
}

/** 优先监控栏目/首页，而不是某一篇具体文章；只有文章页证据时回退到站点根路径。 */
export function chooseFrequentFollowUrl(domain: DomainVisitStats): string | null {
  const supported = domain.candidates.filter((candidate) => isSupportedWebUrl(candidate.url));
  if (supported.length === 0) {
    return isSupportedWebUrl(`https://${domain.domain}/`) ? `https://${domain.domain}/` : null;
  }

  const root = supported.find((candidate) => {
    try {
      const url = new URL(candidate.url);
      return url.pathname === '/' || url.pathname === '';
    } catch {
      return false;
    }
  });
  if (root) return cleanFollowUrl(root.url);

  const sections = supported.filter((candidate) => isSectionLikeUrl(candidate.url));
  if (sections.length > 0) {
    const best = sections.reduce((current, candidate) => {
      const score = (item: typeof candidate) =>
        item.visitCount * 10 + item.dwellMs / 60_000 + item.lastVisitTime / 86_400_000;
      return score(candidate) > score(current) ? candidate : current;
    }, sections[0]!);
    return cleanFollowUrl(best.url);
  }

  // 只有具体文章页证据时，也优先监控站点根路径；单篇文章通常不会持续更新。
  return `https://${domain.domain}/`;
}

export class FollowingService {
  readonly repository: DiscoveryRepository;
  readonly historyRepository: HistoryRepository;
  readonly tracking: TrackingService;
  readonly discovery: DiscoveryService;
  private readonly settingsRepository: SettingsRepository;

  constructor(private readonly db: WebMemoryDatabase = database) {
    this.repository = new DiscoveryRepository(db);
    this.historyRepository = new HistoryRepository(db);
    this.tracking = new TrackingService(db);
    this.discovery = new DiscoveryService(db);
    this.settingsRepository = new SettingsRepository(db);
  }

  async getOverview(limitUpdates = 30): Promise<FollowingOverview> {
    const [hasPermission, pages, feeds, updates, unreadCount, unreadByPage] = await Promise.all([
      hasCrawlPermissions(),
      this.repository.listTrackedPages(),
      this.repository.listFeeds(),
      this.repository.listPageUpdates(limitUpdates, false),
      this.repository.countUnreadUpdates(),
      this.repository.countUnreadByTrackedPage(),
    ]);

    const items: FollowingItem[] = [];
    for (const page of pages) {
      if (page.id === undefined) continue;
      const unread = unreadByPage[page.id] ?? 0;
      items.push(this.mapPageItem(page, unread));
    }
    for (const feed of feeds) {
      if (feed.id === undefined) continue;
      items.push(this.mapFeedItem(feed));
    }

    const statusPriority: Record<FollowingItem['status'], number> = { updated: 0, error: 1, ok: 2, pending: 3, paused: 4 };
    items.sort(
      (a, b) =>
        statusPriority[a.status] - statusPriority[b.status] ||
        Number(b.enabled) - Number(a.enabled) ||
        b.lastCheckedAt - a.lastCheckedAt ||
        b.createdAt - a.createdAt,
    );

    return { hasPermission, items, updates, unreadCount };
  }

  private mapPageItem(page: TrackedPageRecord, unread: number): FollowingItem {
    let status: FollowingItem['status'];
    let statusText: string;
    let statusDetail: string;
    if (!page.enabled) {
      status = 'paused';
      statusText = '已暂停';
      statusDetail = '已暂停检查，可随时恢复。';
    } else if (page.lastStatus === 'error') {
      status = 'error';
      statusText = '检查失败';
      statusDetail = page.lastError || '最近一次检查失败，稍后会自动重试。';
    } else if (page.lastStatus === 'never' || !page.lastContentHash) {
      status = 'pending';
      statusText = '等待首次检查';
      statusDetail = page.lastError || '尚未成功读取页面内容，下一次检查会自动重试。';
    } else if (unread > 0) {
      status = 'updated';
      statusText = '发现更新';
      statusDetail = `有 ${unread} 条未读更新，累计发现 ${page.changeCount} 次变化。`;
    } else {
      status = 'ok';
      statusText = '正常监控';
      statusDetail = page.changeCount > 0 ? `累计发现 ${page.changeCount} 次变化。` : '暂未发现新变化。';
    }
    return {
      kind: 'page',
      id: page.id!,
      title: page.title,
      url: page.url,
      domain: page.domain,
      enabled: page.enabled,
      status,
      statusText,
      statusDetail,
      sourceLabel: '网页更新',
      lastCheckedAt: page.lastCheckedAt,
      nextCheckAt: page.nextCheckAt,
      intervalMinutes: page.intervalMinutes,
      effectiveIntervalMinutes: getEffectiveIntervalMinutes(page),
      scheduleMode: getScheduleMode(page.scheduleMode),
      failureCount: page.failureCount,
      unreadUpdates: unread,
      changeCount: page.changeCount,
      lastError: page.lastError,
      createdAt: page.createdAt,
    };
  }

  private mapFeedItem(feed: FeedRecord): FollowingItem {
    const effectiveIntervalMinutes = getEffectiveIntervalMinutes(
      feed,
      DEFAULT_FEED_INTERVAL_MINUTES,
    );
    const retryMinutes = feed.lastStatus === 'error'
      ? getFailureBackoffMinutes(feed.failureCount ?? 0, feed.lastError, effectiveIntervalMinutes)
      : effectiveIntervalMinutes;
    const nextCheckAt = feed.enabled && feed.lastFetchedAt > 0
      ? feed.lastFetchedAt + retryMinutes * 60_000
      : undefined;

    let status: FollowingItem['status'];
    let statusText: string;
    let statusDetail: string;
    if (!feed.enabled) {
      status = 'paused';
      statusText = '已暂停';
      statusDetail = '已暂停抓取，可随时恢复。';
    } else if (feed.lastStatus === 'error') {
      status = 'error';
      statusText = '检查失败';
      statusDetail = feed.lastError || '最近一次抓取失败，稍后会自动重试。';
    } else if (feed.lastStatus === 'never') {
      status = 'pending';
      statusText = '等待首次检查';
      statusDetail = '尚未成功抓取该订阅源。';
    } else {
      status = 'ok';
      statusText = '正常监控';
      statusDetail = feed.itemCount > 0 ? `最近读取到 ${feed.itemCount} 条内容。` : '暂时没有新内容。';
    }
    return {
      kind: 'feed',
      id: feed.id!,
      title: feed.title,
      url: feed.url,
      domain: feed.domain,
      enabled: feed.enabled,
      status,
      statusText,
      statusDetail,
      sourceLabel: getFeedSourceLabel(feed.url),
      lastCheckedAt: feed.lastFetchedAt,
      nextCheckAt,
      intervalMinutes: feed.intervalMinutes ?? DEFAULT_FEED_INTERVAL_MINUTES,
      effectiveIntervalMinutes,
      scheduleMode: getScheduleMode(feed.scheduleMode),
      failureCount: feed.failureCount,
      unreadUpdates: 0,
      itemCount: feed.itemCount,
      lastError: feed.lastError,
      createdAt: feed.createdAt,
    };
  }

  async getDefaultInterval(): Promise<number> {
    const raw = await this.settingsRepository.getValue<number>(FOLLOWING_INTERVAL_KEY, DEFAULT_FOLLOWING_INTERVAL_MINUTES);
    return Math.max(5, Math.min(10_080, Math.round(Number.isFinite(raw) ? raw : DEFAULT_FOLLOWING_INTERVAL_MINUTES)));
  }

  async addFollow(
    rawUrl: string,
    options: {
      sourceType?: TrackedPageSourceType;
      /** 自动发现时，首次抓取失败的网页不保留错误项，避免高频站点失败后塞满关注列表。 */
      persistFailedPage?: boolean;
    } = {},
  ): Promise<FollowingAddResult> {
    const trimmed = rawUrl.trim();
    const sourceType = options.sourceType ?? 'custom';
    if (!isSupportedWebUrl(trimmed)) throw new Error('请输入有效的 http:// 或 https:// 网页地址。');
    assertSafePublicHttpUrl(trimmed);
    if (!(await hasCrawlPermissions())) {
      throw new Error('需要先授权网站抓取权限，才能添加关注。');
    }

    const github = resolveGitHubFeed(trimmed);
    if (github) {
      const fetched = await crawlFeed(github.feedUrl);
      const saved = await this.saveFeed(fetched, {
        siteUrl: github.siteUrl,
        preferredTitle: github.suggestedTitle,
        sourceType,
      });
      await this.rememberFollowDecision(saved.domain, saved.url, 'feed', sourceType);
      return {
        kind: 'feed',
        id: saved.id!,
        title: saved.title,
        url: saved.url,
        sourceLabel: getFeedSourceLabel(saved.url),
        firstStatus: 'ok',
      };
    }

    if (isFeedLikeUrl(trimmed)) {
      const fetched = await crawlFeed(trimmed);
      const saved = await this.saveFeed(fetched, {
        siteUrl: new URL(trimmed).origin,
        sourceType,
      });
      await this.rememberFollowDecision(saved.domain, saved.url, 'feed', sourceType);
      return {
        kind: 'feed',
        id: saved.id!,
        title: saved.title,
        url: saved.url,
        sourceLabel: getFeedSourceLabel(saved.url),
        firstStatus: 'ok',
      };
    }

    if (isSectionLikeUrl(trimmed)) {
      const verified = await discoverAndVerifyFeeds(trimmed).catch(() => []);
      if (verified.length > 0) {
        const fetched = verified[0]!;
        const saved = await this.saveFeed(fetched, {
          siteUrl: new URL(trimmed).origin,
          sourceType,
        });
        await this.rememberFollowDecision(saved.domain, saved.url, 'feed', sourceType);
        return {
          kind: 'feed',
          id: saved.id!,
          title: saved.title,
          url: saved.url,
          sourceLabel: getFeedSourceLabel(saved.url),
          firstStatus: 'ok',
        };
      }
    }

    const interval = await this.getDefaultInterval();
    const page = await this.tracking.addTrackedPage(trimmed, interval, sourceType);
    if (options.persistFailedPage === false && page.lastStatus === 'error' && page.id !== undefined) {
      const error = page.lastError || '页面暂时无法访问';
      await this.tracking.removeTrackedPage(page.id).catch(() => undefined);
      throw new Error(error);
    }
    await this.rememberFollowDecision(page.domain, page.url, 'page', sourceType);
    return {
      kind: 'page',
      id: page.id!,
      title: page.title,
      url: page.url,
      sourceLabel: '网页更新',
      firstStatus: page.lastStatus,
      ...(page.lastError ? { error: page.lastError } : {}),
    };
  }

  private async rememberFollowDecision(
    domain: string,
    url: string,
    kind: FollowItemKind,
    sourceType: TrackedPageSourceType,
  ): Promise<void> {
    await this.discovery.recordAutoSourceDecision(domain, {
      status: 'added',
      url,
      kind,
      manual: sourceType === 'custom',
    }).catch(() => undefined);
  }

  private async saveFeed(
    fetched: FetchedFeed,
    options: { siteUrl: string; preferredTitle?: string; sourceType?: TrackedPageSourceType },
  ): Promise<FeedRecord> {
    const now = Date.now();
    const saved = await this.repository.upsertFeed({
      url: fetched.url,
      siteUrl: options.siteUrl,
      title: options.preferredTitle || fetched.title || getDomainFromUrl(fetched.url),
      domain: getDomainFromUrl(fetched.url),
      sourceType: options.sourceType === 'auto' ? 'auto' : 'custom',
      enabled: true,
      intervalMinutes: DEFAULT_FEED_INTERVAL_MINUTES,
      lastFetchedAt: now,
      lastStatus: 'ok',
      lastError: '',
      itemCount: fetched.items.length,
    });
    if (!(await this.discovery.getEnabledSetting())) {
      await this.discovery.setEnabled(true);
    }
    return saved;
  }

  /**
   * 根据近 30 天的高频浏览自动建立关注：有 RSS 就订阅，没有就监控稳定的栏目/首页。
   * 全局最多每 6 小时跑一次；单域名失败 24 小时后重试，用户删除后不会自动复活。
   */
  async autoFollowFrequentSites(options: { force?: boolean } = {}): Promise<AutoFollowResult> {
    const result: AutoFollowResult = {
      scannedDomains: 0,
      candidateDomains: 0,
      added: 0,
      feeds: 0,
      pages: 0,
      skipped: 0,
    };

    if (!(await hasCrawlPermissions())) return result;
    if (!(await this.discovery.getAutoDiscoveryEnabled())) return result;

    const now = Date.now();
    if (!options.force) {
      const lastRun = await this.settingsRepository.getValue<number>(AUTO_FOLLOW_LAST_RUN_KEY, 0);
      if (now - lastRun < AUTO_FOLLOW_RUN_INTERVAL_MS) return result;
    }
    await this.settingsRepository.setValue(AUTO_FOLLOW_LAST_RUN_KEY, now);

    const [domainStats, feeds, pages, decisions] = await Promise.all([
      this.historyRepository.getFrequentDomains(now - AUTO_FOLLOW_WINDOW_MS, {
        limit: 12,
        minVisits: AUTO_FOLLOW_MIN_VISITS,
        minDwellMs: AUTO_FOLLOW_MIN_DWELL_MS,
      }),
      this.repository.listFeeds(),
      this.repository.listTrackedPages(),
      this.discovery.getAutoSourceDecisions(),
    ]);

    result.scannedDomains = domainStats.length;
    const existingDomains = new Set(
      [...feeds, ...pages]
        .map((item) => item.domain.trim().toLowerCase())
        .filter(Boolean),
    );

    const candidates: DomainVisitStats[] = [];
    for (const stat of domainStats) {
      const domain = stat.domain.trim().toLowerCase();
      const decision = decisions[domain];
      const failedAndCooling =
        decision?.status === 'failed' &&
        typeof decision.nextAttemptAt === 'number' &&
        now < decision.nextAttemptAt;

      if (
        isLowSignalFollowDomain(domain) ||
        existingDomains.has(domain) ||
        decision?.status === 'dismissed' ||
        failedAndCooling
      ) {
        result.skipped += 1;
        continue;
      }

      candidates.push(stat);
      if (candidates.length >= AUTO_FOLLOW_MAX_DOMAINS) break;
    }

    result.candidateDomains = candidates.length;
    for (const stat of candidates) {
      const domain = stat.domain.trim().toLowerCase();
      const url = chooseFrequentFollowUrl(stat);
      if (!url) {
        result.skipped += 1;
        continue;
      }

      try {
        const added = await this.addFollow(url, {
          sourceType: 'auto',
          persistFailedPage: false,
        });
        result.added += 1;
        if (added.kind === 'feed') result.feeds += 1;
        else result.pages += 1;
        await this.discovery.recordAutoSourceDecision(domain, {
          status: 'added',
          url: added.url,
          kind: added.kind,
        });
      } catch (error) {
        result.skipped += 1;
        await this.discovery.recordAutoSourceDecision(domain, {
          status: 'failed',
          url,
          nextAttemptAt: Date.now() + AUTO_FOLLOW_FAILURE_RETRY_MS,
        }).catch(() => undefined);
      }
    }

    return result;
  }

  async setEnabled(kind: FollowItemKind, id: number, enabled: boolean): Promise<void> {
    if (kind === 'page') await this.tracking.setEnabled(id, enabled);
    else await this.discovery.toggleFeed(id, enabled);
  }

  async setInterval(kind: FollowItemKind, id: number, intervalMinutes: number): Promise<void> {
    if (kind === 'page') await this.tracking.setInterval(id, intervalMinutes);
    else await this.discovery.setFeedInterval(id, intervalMinutes);
  }

  async setAutoInterval(kind: FollowItemKind, id: number): Promise<void> {
    if (kind === 'page') await this.tracking.setAutoInterval(id);
    else await this.discovery.setFeedAutoInterval(id);
  }

  async remove(kind: FollowItemKind, id: number): Promise<void> {
    let domain: string | undefined;
    if (kind === 'page') {
      domain = (await this.repository.getTrackedPage(id))?.domain;
      await this.tracking.removeTrackedPage(id);
    } else {
      domain = (await this.repository.getFeed(id))?.domain;
      await this.discovery.deleteFeed(id);
    }
    // 用户显式删除后，不再因为高频访问自动把同一站点加回来；手动添加会清除该决策。
    if (domain) {
      await this.discovery.dismissAutoSource(domain, kind).catch(() => undefined);
    }
  }

  checkPageNow(id: number, notifier?: TrackChangeNotifier) {
    return this.tracking.checkTrackedPage(id, notifier);
  }
}

export const followingService = new FollowingService(database);
