import type {
  FeedRecord,
  FollowItemKind,
  FollowingAddResult,
  FollowingItem,
  FollowingOverview,
  TrackedPageRecord,
} from '../types';
import { DiscoveryRepository } from '../database/discoveryRepository';
import { SettingsRepository } from '../database/settingsRepository';
import { database, type WebMemoryDatabase } from '../database/db';
import { TrackingService, type TrackChangeNotifier } from './trackingService';
import { DiscoveryService } from './discoveryService';
import { hasCrawlPermissions } from './permissionService';
import { crawlFeed, discoverAndVerifyFeeds, type FetchedFeed } from '../collectors/webCrawler';
import {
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

export class FollowingService {
  readonly repository: DiscoveryRepository;
  readonly tracking: TrackingService;
  readonly discovery: DiscoveryService;
  private readonly settingsRepository: SettingsRepository;

  constructor(private readonly db: WebMemoryDatabase = database) {
    this.repository = new DiscoveryRepository(db);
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

  async addFollow(rawUrl: string): Promise<FollowingAddResult> {
    const trimmed = rawUrl.trim();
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
      });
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
      const saved = await this.saveFeed(fetched, { siteUrl: new URL(trimmed).origin });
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
        const saved = await this.saveFeed(fetched, { siteUrl: new URL(trimmed).origin });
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
    const page = await this.tracking.addTrackedPage(trimmed, interval);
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

  private async saveFeed(
    fetched: FetchedFeed,
    options: { siteUrl: string; preferredTitle?: string },
  ): Promise<FeedRecord> {
    const now = Date.now();
    const saved = await this.repository.upsertFeed({
      url: fetched.url,
      siteUrl: options.siteUrl,
      title: options.preferredTitle || fetched.title || getDomainFromUrl(fetched.url),
      domain: getDomainFromUrl(fetched.url),
      sourceType: 'custom',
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
    if (kind === 'page') await this.tracking.removeTrackedPage(id);
    else await this.discovery.deleteFeed(id);
  }

  checkPageNow(id: number, notifier?: TrackChangeNotifier) {
    return this.tracking.checkTrackedPage(id, notifier);
  }
}

export const followingService = new FollowingService(database);
