import type {
  PageUpdateRecord,
  TrackedPageRecord,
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
import { UPDATE_NOTIFICATIONS_KEY } from './discoverConfig';
import { getDomainFromUrl } from '../utils/url';
import { assertSafePublicHttpUrl } from '../utils/urlSafety';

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

  async addTrackedPage(rawUrl: string, intervalMinutes = 60): Promise<TrackedPageRecord> {
    const trimmed = rawUrl.trim();
    assertSafePublicHttpUrl(trimmed);
    if (!(await hasCrawlPermissions())) {
      throw new Error('需要先授权网站抓取权限，才能定期检查页面更新。');
    }
    const url = canonicalizeUrl(trimmed);
    const boundedInterval = Math.max(5, Math.min(10_080, Math.round(intervalMinutes)));
    const now = Date.now();

    let snapshot: { title: string; text: string } | null = null;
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
      intervalMinutes: boundedInterval,
      enabled: true,
      lastCheckedAt: now,
      nextCheckAt: now + boundedInterval * 60_000,
      lastContentHash: hash,
      lastContentText: text,
      lastStatus: snapshot ? 'ok' : 'error',
      lastError: errorMessage,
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

  async setEnabled(id: number, enabled: boolean): Promise<void> {
    const patch: Partial<Omit<TrackedPageRecord, 'id' | 'createdAt'>> = { enabled };
    if (enabled) patch.nextCheckAt = Date.now() + 60_000;
    await this.repository.updateTrackedPage(id, patch);
  }

  async setInterval(id: number, intervalMinutes: number): Promise<void> {
    const bounded = Math.max(5, Math.min(10_080, Math.round(intervalMinutes)));
    await this.repository.updateTrackedPage(id, {
      intervalMinutes: bounded,
      nextCheckAt: Date.now() + bounded * 60_000,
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
    const page = await this.repository.getTrackedPage(id);
    if (!page) return { pageId: id, url: '', status: 'error', error: '跟踪记录不存在' };
    const now = Date.now();

    try {
      const snapshot = await crawlPageSnapshot(page.url);
      const normalizedHash = await hashText(normalizeContentForHash(snapshot.text));
      const nextCheckAt = now + page.intervalMinutes * 60_000;
      const nextTitle = snapshot.title || page.title;

      if (!page.lastContentHash) {
        await this.repository.updateTrackedPage(id, {
          title: nextTitle,
          lastContentHash: normalizedHash,
          lastContentText: snapshot.text,
          lastCheckedAt: now,
          nextCheckAt,
          lastStatus: 'ok',
          lastError: '',
        });
        if (id !== undefined) {
          const existingSnapshot = await this.repository.getLatestPageSnapshot(id);
          if (!existingSnapshot) {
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
        }
        return { pageId: id, url: page.url, status: 'unchanged' };
      }

      if (normalizedHash !== page.lastContentHash) {
        const titleChanged = Boolean(snapshot.title && page.title && snapshot.title !== page.title);
        const analysis = analyzeContentChange(page.lastContentText, snapshot.text, { titleChanged });

        if (!analysis.meaningful) {
          // 动态时间/计数等噪声变化不生成更新记录，只静默刷新基准。
          await this.repository.updateTrackedPage(id, {
            title: nextTitle,
            lastContentHash: normalizedHash,
            lastContentText: snapshot.text,
            lastCheckedAt: now,
            nextCheckAt,
            lastStatus: 'ok',
            lastError: '',
          });
          return { pageId: id, url: page.url, status: 'unchanged' };
        }

        const updatedPage: TrackedPageRecord = {
          ...page,
          title: nextTitle,
          lastContentHash: normalizedHash,
          lastContentText: snapshot.text,
          lastCheckedAt: now,
          nextCheckAt,
          lastStatus: 'ok',
          lastError: '',
          lastChangeAt: now,
          changeCount: page.changeCount + 1,
          updatedAt: now,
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

      await this.repository.updateTrackedPage(id, {
        title: nextTitle,
        lastCheckedAt: now,
        nextCheckAt,
        lastStatus: 'ok',
        lastError: '',
      });
      return { pageId: id, url: page.url, status: 'unchanged' };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.repository.updateTrackedPage(id, {
        lastCheckedAt: now,
        nextCheckAt: now + Math.min(page.intervalMinutes, 60) * 60_000,
        lastStatus: 'error',
        lastError: message,
      });
      return { pageId: id, url: page.url, status: 'error', error: message };
    }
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
