import type {
  PageUpdateRecord,
  QuickTrackResult,
  TrackedPageRecord,
  TrackedPageSourceType,
  TrackCheckOutcome,
  TrackingOverview,
  UpdateDiff,
} from '../types';
import { DiscoveryRepository } from '../database/discoveryRepository';
import { SettingsRepository } from '../database/settingsRepository';
import { database, type WebMemoryDatabase } from '../database/db';
import { canonicalizeUrl } from '../analysis/canonical';
import { analyzeContentChange, hashText, normalizeContentForHash } from '../analysis/contentParser';
import { crawlPageSnapshot } from '../collectors/webCrawler';
import { hasCrawlPermissions } from './permissionService';
import {
  DEFAULT_FOLLOWING_INTERVAL_MINUTES,
  FOLLOWING_INTERVAL_KEY,
  UPDATE_NOTIFICATIONS_KEY,
} from './discoverConfig';
import { getDomainFromUrl } from '../utils/url';
import { assertSafePublicHttpUrl } from '../utils/urlSafety';
import {
  clampPollInterval,
  getAdaptiveIntervalMinutes,
  getEffectiveIntervalMinutes,
  getFailureBackoffMinutes,
  getScheduleMode,
  nextAdaptiveCheckAt,
  nextRecentWindowStart,
} from '../utils/schedule';

export type TrackChangeNotifier = (page: TrackedPageRecord, update: PageUpdateRecord) => Promise<void> | void;

export class TrackingService {
  readonly repository: DiscoveryRepository;
  private readonly settingsRepository: SettingsRepository;
  private readonly inFlight = new Map<number, Promise<TrackCheckOutcome>>();

  constructor(private readonly db: WebMemoryDatabase = database) {
    this.repository = new DiscoveryRepository(db);
    this.settingsRepository = new SettingsRepository(db);
  }

  async getOverview(limitUpdates = 30): Promise<TrackingOverview> {
    const [hasPermission, pages, updates, unreadCount] = await Promise.all([
      hasCrawlPermissions(),
      this.repository.listTrackedPages(),
      this.repository.listPageUpdates(limitUpdates, false),
      this.repository.countUnreadUpdates(),
    ]);
    return { hasPermission, pages, updates, unreadCount };
  }

  async addTrackedPage(
    rawUrl: string,
    intervalMinutes = 60,
    sourceType: TrackedPageRecord['sourceType'] = 'custom',
  ): Promise<TrackedPageRecord> {
    const trimmed = rawUrl.trim();
    assertSafePublicHttpUrl(trimmed);
    if (!(await hasCrawlPermissions())) {
      throw new Error('需要先授权网站抓取权限，才能定期检查页面更新。');
    }
    const url = canonicalizeUrl(trimmed);
    const boundedInterval = clampPollInterval(intervalMinutes);
    const now = Date.now();

    let snapshot: Awaited<ReturnType<typeof crawlPageSnapshot>> | null = null;
    let errorMessage = '';
    try {
      snapshot = await crawlPageSnapshot(url);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : String(err);
    }

    const text = snapshot?.text ?? '';
    const hash = text ? await hashText(normalizeContentForHash(text)) : '';
    const domain = getDomainFromUrl(url);
    const saved = await this.repository.putTrackedPage({
      url,
      title: snapshot?.title || trimmed,
      domain,
      sourceType,
      intervalMinutes: boundedInterval,
      scheduleMode: 'auto',
      effectiveIntervalMinutes: boundedInterval,
      failureCount: 0,
      unchangedCheckCount: 0,
      recentChangeCount: 0,
      recentWindowStartAt: now,
      enabled: true,
      lastCheckedAt: now,
      nextCheckAt: now + boundedInterval * 60_000,
      lastContentHash: hash,
      lastContentText: text,
      lastStatus: snapshot ? 'ok' : 'error',
      lastError: errorMessage,
      httpEtag: snapshot?.etag || '',
      httpLastModified: snapshot?.lastModified || '',
      changeCount: 0,
    });
    if (saved.id !== undefined && text) {
      await this.repository.addPageSnapshot({
        trackedPageId: saved.id,
        url,
        title: saved.title,
        contentHash: hash,
        text,
        capturedAt: now,
      });
      await this.repository.prunePageSnapshots(saved.id, 4);
    }
    return saved;
  }

  async trackPageQuickly(input: { url: string; title?: string; intervalMinutes?: number }): Promise<QuickTrackResult> {
    const trimmed = input.url.trim();
    assertSafePublicHttpUrl(trimmed);
    const url = canonicalizeUrl(trimmed);
    const configured =
      input.intervalMinutes ??
      (await this.settingsRepository.getValue<number>(FOLLOWING_INTERVAL_KEY, DEFAULT_FOLLOWING_INTERVAL_MINUTES));
    const boundedInterval = clampPollInterval(Number.isFinite(configured) ? configured : DEFAULT_FOLLOWING_INTERVAL_MINUTES);
    const title = (input.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) || url;
    return this.repository.quickTrackPage({
      url,
      title,
      domain: getDomainFromUrl(url),
      intervalMinutes: boundedInterval,
    });
  }

  async markPermissionRequired(id: number): Promise<void> {
    const page = await this.repository.getTrackedPage(id);
    if (!page) return;
    await this.repository.updateTrackedPage(id, {
      lastError: '尚未授予网站访问权限，授权后将自动检查更新。',
    });
  }

  async setEnabled(id: number, enabled: boolean): Promise<void> {
    const patch: Partial<Omit<TrackedPageRecord, 'id' | 'createdAt'>> = { enabled };
    if (enabled) patch.nextCheckAt = Date.now() + 60_000;
    await this.repository.updateTrackedPage(id, patch);
  }

  async setInterval(id: number, intervalMinutes: number): Promise<void> {
    const bounded = clampPollInterval(intervalMinutes);
    await this.repository.updateTrackedPage(id, {
      intervalMinutes: bounded,
      scheduleMode: 'manual',
      effectiveIntervalMinutes: bounded,
      nextCheckAt: Date.now() + bounded * 60_000,
    });
  }

  async setAutoInterval(id: number): Promise<void> {
    const page = await this.repository.getTrackedPage(id);
    if (!page) return;
    const effective = getEffectiveIntervalMinutes(page);
    await this.repository.updateTrackedPage(id, {
      scheduleMode: 'auto',
      effectiveIntervalMinutes: effective,
      nextCheckAt: Date.now() + 60_000,
    });
  }

  async removeTrackedPage(id: number): Promise<void> {
    await this.repository.deleteTrackedPage(id);
  }

  async checkTrackedPage(id: number, notifier?: TrackChangeNotifier): Promise<TrackCheckOutcome> {
    const running = this.inFlight.get(id);
    if (running) return running;
    const run = this.doCheckTrackedPage(id, notifier).finally(() => {
      this.inFlight.delete(id);
    });
    this.inFlight.set(id, run);
    return run;
  }

  private async doCheckTrackedPage(id: number, notifier?: TrackChangeNotifier): Promise<TrackCheckOutcome> {
    const initial = await this.repository.getTrackedPage(id);
    if (!initial) return { pageId: id, url: '', status: 'error', error: '跟踪记录不存在' };
    if (!(await hasCrawlPermissions())) {
      return { pageId: id, url: initial.url, status: 'error', error: '需要先授权网站抓取权限，才能检查页面更新。' };
    }

    let snapshot: Awaited<ReturnType<typeof crawlPageSnapshot>>;
    try {
      snapshot = await crawlPageSnapshot(initial.url, {
        ...(initial.httpEtag ? { etag: initial.httpEtag } : {}),
        ...(initial.httpLastModified ? { lastModified: initial.httpLastModified } : {}),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const failedAt = Date.now();
      const current = await this.repository.getTrackedPage(id);
      if (!current) return { pageId: id, url: initial.url, status: 'error', error: '跟踪记录已取消' };
      const failureCount = (current.failureCount ?? 0) + 1;
      const retryMinutes = getFailureBackoffMinutes(
        failureCount,
        message,
        getEffectiveIntervalMinutes(current),
      );
      await this.repository.updateTrackedPage(id, {
        lastCheckedAt: failedAt,
        nextCheckAt: failedAt + retryMinutes * 60_000,
        lastStatus: 'error',
        lastError: message,
        failureCount,
      });
      return { pageId: id, url: initial.url, status: 'error', error: message };
    }

    const current = await this.repository.getTrackedPage(id);
    if (!current) return { pageId: id, url: initial.url, status: 'error', error: '跟踪记录已取消' };
    const page = current;
    const now = Date.now();
    const httpEtag = snapshot.etag || '';
    const httpLastModified = snapshot.lastModified || '';
    const validators = { httpEtag, httpLastModified };

    if (snapshot.notModified) {
      const schedule = this.buildSuccessSchedule(page, now, { hasUpdate: false });
      await this.repository.updateTrackedPage(id, {
        lastCheckedAt: now,
        lastStatus: 'ok',
        lastError: '',
        ...validators,
        ...schedule,
      });
      return { pageId: id, url: page.url, status: 'unchanged' };
    }

    const normalizedHash = await hashText(normalizeContentForHash(snapshot.text));
    const nextTitle = snapshot.title || page.title;

    if (!page.lastContentHash) {
      const schedule = this.buildSuccessSchedule(page, now, {
        hasUpdate: false,
        countUnchanged: false,
      });
      await this.repository.updateTrackedPage(id, {
        title: nextTitle,
        lastContentHash: normalizedHash,
        lastContentText: snapshot.text,
        lastCheckedAt: now,
        lastStatus: 'ok',
        lastError: '',
        ...validators,
        ...schedule,
      });
      const existingSnapshot = await this.repository.getLatestPageSnapshot(id);
      if (!existingSnapshot && (await this.repository.getTrackedPage(id))) {
        await this.repository.addPageSnapshot({
          trackedPageId: id,
          url: page.url,
          title: nextTitle,
          contentHash: normalizedHash,
          text: snapshot.text,
          capturedAt: now,
        });
        await this.repository.prunePageSnapshots(id, 4);
      }
      return { pageId: id, url: page.url, status: 'unchanged' };
    }

    if (normalizedHash !== page.lastContentHash) {
      const titleChanged = Boolean(snapshot.title && page.title && snapshot.title !== page.title);
      const analysis = analyzeContentChange(page.lastContentText, snapshot.text, { titleChanged });

      if (!analysis.meaningful) {
        // 动态时间/计数等噪声变化不生成更新记录，只静默刷新基准。
        const schedule = this.buildSuccessSchedule(page, now, { hasUpdate: false });
        await this.repository.updateTrackedPage(id, {
          title: nextTitle,
          lastContentHash: normalizedHash,
          lastContentText: snapshot.text,
          lastCheckedAt: now,
          lastStatus: 'ok',
          lastError: '',
          ...validators,
          ...schedule,
        });
        return { pageId: id, url: page.url, status: 'unchanged' };
      }

      const schedule = this.buildSuccessSchedule(page, now, {
        hasUpdate: true,
        lastActivityAt: now,
      });
      const updatedPage: TrackedPageRecord = {
        ...page,
        title: nextTitle,
        lastContentHash: normalizedHash,
        lastContentText: snapshot.text,
        lastCheckedAt: now,
        lastStatus: 'ok',
        lastError: '',
        lastChangeAt: now,
        changeCount: page.changeCount + 1,
        updatedAt: now,
        ...validators,
        ...schedule,
      };
      const beforeSnapshot = await this.repository.getLatestPageSnapshot(id);
      const eventRecord = await this.repository.savePageUpdateAndTrackedPage(
        updatedPage,
        {
          trackedPageId: id,
          url: page.url,
          title: updatedPage.title,
          summary: analysis.summary,
          changedAt: now,
          read: false,
          important: analysis.important,
          ...(beforeSnapshot?.id !== undefined ? { beforeSnapshotId: beforeSnapshot.id } : {}),
        },
        {
          url: page.url,
          title: updatedPage.title,
          contentHash: normalizedHash,
          text: snapshot.text,
          capturedAt: now,
        },
      );
      if (!eventRecord) {
        return { pageId: id, url: page.url, status: 'error', error: '跟踪记录已取消' };
      }

      const notificationsEnabled = await this.settingsRepository.getValue<boolean>(UPDATE_NOTIFICATIONS_KEY, true);
      const shouldNotify = analysis.important && notificationsEnabled;
      if (shouldNotify) await notifier?.(updatedPage, eventRecord);
      return {
        pageId: id,
        url: page.url,
        status: 'changed',
        summary: analysis.summary,
        important: analysis.important,
        notified: shouldNotify,
      };
    }

    const schedule = this.buildSuccessSchedule(page, now, { hasUpdate: false });
    await this.repository.updateTrackedPage(id, {
      title: nextTitle,
      lastCheckedAt: now,
      lastStatus: 'ok',
      lastError: '',
      ...validators,
      ...schedule,
    });
    return { pageId: id, url: page.url, status: 'unchanged' };
  }

  private buildSuccessSchedule(
    page: TrackedPageRecord,
    now: number,
    options: { hasUpdate: boolean; countUnchanged?: boolean; lastActivityAt?: number },
  ) {
    const hasUpdate = options.hasUpdate;
    const unchangedCheckCount = hasUpdate
      ? 0
      : options.countUnchanged === false
        ? (page.unchangedCheckCount ?? 0)
        : (page.unchangedCheckCount ?? 0) + 1;

    let recentWindowStartAt = page.recentWindowStartAt;
    let recentChangeCount = page.recentChangeCount ?? 0;
    if (hasUpdate) {
      const previousWindowStart = recentWindowStartAt;
      recentWindowStartAt = nextRecentWindowStart(previousWindowStart, now);
      recentChangeCount = (recentWindowStartAt === previousWindowStart ? recentChangeCount : 0) + 1;
    }

    const effectiveIntervalMinutes = getAdaptiveIntervalMinutes({
      mode: page.scheduleMode,
      baseIntervalMinutes: page.intervalMinutes,
      effectiveIntervalMinutes: page.effectiveIntervalMinutes,
      unchangedCheckCount,
      recentChangeCount,
      lastActivityAt: options.lastActivityAt ?? page.lastChangeAt ?? page.createdAt,
      createdAt: page.createdAt,
      now,
      hasUpdate,
    });

    return {
      nextCheckAt: nextAdaptiveCheckAt(now, effectiveIntervalMinutes),
      effectiveIntervalMinutes,
      failureCount: 0,
      unchangedCheckCount,
      recentChangeCount,
      recentWindowStartAt,
    };
  }

  async getUpdateDiff(update: PageUpdateRecord): Promise<UpdateDiff> {
    const [before, after] = await Promise.all([
      this.repository.getPageSnapshot(update.beforeSnapshotId),
      this.repository.getPageSnapshot(update.afterSnapshotId),
    ]);
    if (!before?.text || !after?.text) {
      return { before, after, added: [], removed: [] };
    }
    const analysis = analyzeContentChange(before.text, after.text);
    return { before, after, added: analysis.added, removed: analysis.removed };
  }

  async checkDuePages(limit = 5, notifier?: TrackChangeNotifier): Promise<TrackCheckOutcome[]> {
    if (!(await hasCrawlPermissions())) return [];
    const due = await this.repository.getDueTrackedPages(Date.now(), limit);
    const outcomes: TrackCheckOutcome[] = [];
    for (let i = 0; i < due.length; i += 5) {
      const batch = due.slice(i, i + 5);
      const results = await Promise.all(batch.map((page) => this.checkTrackedPage(page.id!, notifier)));
      outcomes.push(...results);
    }
    return outcomes;
  }

  async markUpdatesRead(ids?: number[]): Promise<void> {
    await this.repository.markUpdatesRead(ids);
  }
}

export const trackingService = new TrackingService(database);
