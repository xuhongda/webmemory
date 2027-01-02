import type {
  DiscoverBackup,
  FavoriteRecord,
  FeedRecord,
  PageSnapshotRecord,
  PageUpdateRecord,
  QuickTrackResult,
  RecommendationRecord,
  TrackedPageRecord,
} from '../types';
import { database, type WebMemoryDatabase } from './db';

export class DiscoveryRepository {
  constructor(private readonly db: WebMemoryDatabase = database) {}

  async listFeeds(): Promise<FeedRecord[]> {
    const feeds = await this.db.feeds.toArray();
    return feeds.sort((a, b) => Number(b.enabled) - Number(a.enabled) || b.createdAt - a.createdAt);
  }

  async getFeed(id: number): Promise<FeedRecord | undefined> {
    return this.db.feeds.get(id);
  }

  async upsertFeed(input: Omit<FeedRecord, 'id' | 'createdAt' | 'updatedAt'>): Promise<FeedRecord> {
    const now = Date.now();
    return this.db.transaction('rw', this.db.feeds, async () => {
      const existing = await this.db.feeds.where('url').equals(input.url).first();
      const row: FeedRecord = {
        ...existing,
        ...input,
        id: existing?.id,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      await this.db.feeds.put(row);
      return row;
    });
  }

  async updateFeed(id: number, patch: Partial<Omit<FeedRecord, 'id' | 'url' | 'createdAt'>>): Promise<void> {
    await this.db.feeds.update(id, { ...patch, updatedAt: Date.now() });
  }

  async deleteFeed(id: number): Promise<void> {
    await this.db.feeds.delete(id);
  }

  async listStoredRecommendations(): Promise<RecommendationRecord[]> {
    return this.db.recommendations.toArray();
  }

  /** 按 externalId 取单条候选：收藏/点踩时要用它找回题材家族。 */
  async getByExternalId(externalId: string): Promise<RecommendationRecord | undefined> {
    if (!externalId) return undefined;
    return this.db.recommendations.where('externalId').equals(externalId).first();
  }

  async countExistingRecommendations(externalIds: string[]): Promise<number> {
    const ids = [...new Set(externalIds.filter(Boolean))];
    if (ids.length === 0) return 0;
    return this.db.recommendations.where('externalId').anyOf(ids).count();
  }

  async countActiveRecommendations(): Promise<number> {
    return this.db.recommendations.filter((item) => item.feedback !== 'down').count();
  }

  async mergeScoredRecommendations(items: Omit<RecommendationRecord, 'id' | 'fetchedAt'>[], keepExternalIds?: Set<string>): Promise<number> {
    const now = Date.now();
    return this.db.transaction('rw', this.db.recommendations, async () => {
      const existing = await this.db.recommendations.toArray();

      if (keepExternalIds) {
        // Remove stale RSS rows that are no longer part of active feed items (preserve feedback-marked ones and search rows).
        // 热点与本地条目没有 feedId，不能用同一个规则保活：热点过 36 小时就下架（否则旧榜单反复出现），
        // 本地「没读完」条目保留 14 天后自然退场。
        const HOT_TTL_MS = 36 * 3_600_000;
        const LOCAL_TTL_MS = 14 * 86_400_000;
        const staleIds = existing
          .filter((row) => {
            if (row.sourceType === 'hot') return !row.feedback && now - row.fetchedAt > HOT_TTL_MS;
            if (row.sourceType === 'local') return !row.feedback && now - row.fetchedAt > LOCAL_TTL_MS;
            if (row.sourceType === 'rss') return !keepExternalIds.has(row.externalId) && !row.feedback;
            return false;
          })
          .map((row) => row.id!)
          .filter(Boolean);
        if (staleIds.length) await this.db.recommendations.bulkDelete(staleIds);
      }

      const toPut: RecommendationRecord[] = [];
      for (const item of items) {
        // Point lookups by unique index (never anyOf with thousands of keys).
        const old = await this.db.recommendations.where('externalId').equals(item.externalId).first();
        const discoveredAt = item.discoveredAt ?? old?.discoveredAt ?? old?.fetchedAt ?? now;
        toPut.push({
          ...item,
          discoveredAt,
          fetchedAt: now,
          ...(old ? { id: old.id } : {}),
          ...((old?.feedback ?? item.feedback) ? { feedback: old?.feedback ?? item.feedback } : {}),
        });
      }
      await this.db.recommendations.bulkPut(toPut);

      // Prune rows older than 21 days and cap table size at 300.
      const all = await this.db.recommendations.toArray();
      const cutoff = now - 21 * 86_400_000;
      all.sort((a, b) => (b.feedback === 'up' ? 1 : 0) - (a.feedback === 'up' ? 1 : 0) || b.score - a.score || b.fetchedAt - a.fetchedAt);
      const keep = all.filter((row, index) => index < 300 && (row.publishedAt === 0 || row.publishedAt >= cutoff || row.feedback === 'up'));
      const keepIds = new Set(keep.map((row) => row.id!).filter(Boolean));
      const pruneIds = all.map((row) => row.id!).filter((id) => !keepIds.has(id));
      if (pruneIds.length) await this.db.recommendations.bulkDelete(pruneIds);
      return items.length;
    });
  }

  async clearRecommendations(): Promise<void> {
    await this.db.recommendations.clear();
  }

  async listFavorites(): Promise<FavoriteRecord[]> {
    const rows = await this.db.favorites.orderBy('savedAt').reverse().toArray();
    return rows;
  }

  async setFavorite(input: Omit<FavoriteRecord, 'id' | 'savedAt'>, saved: boolean): Promise<FavoriteRecord | null> {
    return this.db.transaction('rw', this.db.favorites, async () => {
      const existing = await this.db.favorites.where('externalId').equals(input.externalId).first();
      if (!saved) {
        if (existing?.id) await this.db.favorites.delete(existing.id);
        return null;
      }
      const row: FavoriteRecord = {
        ...input,
        id: existing?.id,
        savedAt: existing?.savedAt ?? Date.now(),
      };
      await this.db.favorites.put(row);
      return row;
    });
  }

  /**
   * 记一次曝光：`shownAt` 只记第一次，`shownCount` 每次累加。
   * 没有这个字段时，系统只能听见「点开/划走」，听不见「看见了但没兴趣」，
   * 配额就只能靠拍脑袋。批量写入，一次事务搞定。
   */
  async markRecommendationsShown(externalIds: string[], now = Date.now()): Promise<number> {
    const ids = [...new Set(externalIds.filter(Boolean))];
    if (ids.length === 0) return 0;
    return this.db.transaction('rw', this.db.recommendations, async () => {
      let touched = 0;
      for (const externalId of ids) {
        const row = await this.db.recommendations.where('externalId').equals(externalId).first();
        if (!row?.id) continue;
        await this.db.recommendations.put({
          ...row,
          shownAt: row.shownAt ?? now,
          shownCount: (row.shownCount ?? 0) + 1,
        });
        touched += 1;
      }
      return touched;
    });
  }

  async setRecommendationFeedback(externalId: string, value: RecommendationRecord['feedback'] | null): Promise<void> {
    const row = await this.db.recommendations.where('externalId').equals(externalId).first();
    if (!row?.id) return;
    const next: RecommendationRecord = { ...row };
    if (value === null) delete next.feedback;
    else next.feedback = value;
    await this.db.recommendations.put(next);
  }

  async listTrackedPages(): Promise<TrackedPageRecord[]> {
    const rows = await this.db.trackedPages.toArray();
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  }

  async getTrackedPage(id: number): Promise<TrackedPageRecord | undefined> {
    return this.db.trackedPages.get(id);
  }

  async putTrackedPage(row: Omit<TrackedPageRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: number }): Promise<TrackedPageRecord> {
    const now = Date.now();
    return this.db.transaction('rw', this.db.trackedPages, async () => {
      const existingByUrl = await this.db.trackedPages.where('url').equals(row.url).first();
      const merged: TrackedPageRecord = {
        ...existingByUrl,
        ...row,
        id: row.id ?? existingByUrl?.id,
        createdAt: existingByUrl?.createdAt ?? now,
        updatedAt: now,
      };
      await this.db.trackedPages.put(merged);
      return merged;
    });
  }

  async updateTrackedPage(id: number, patch: Partial<Omit<TrackedPageRecord, 'id' | 'createdAt'>>): Promise<void> {
    await this.db.trackedPages.update(id, { ...patch, updatedAt: Date.now() });
  }

  async quickTrackPage(input: {
    url: string;
    title: string;
    domain: string;
    intervalMinutes: number;
  }): Promise<QuickTrackResult> {
    const now = Date.now();
    return this.db.transaction('rw', this.db.trackedPages, async () => {
      const existing = await this.db.trackedPages.where('url').equals(input.url).first();
      if (existing) {
        if (existing.enabled) {
          return { page: existing, created: false, resumed: false, alreadyTracked: true };
        }
        const next: TrackedPageRecord = {
          ...existing,
          title: existing.title && existing.title !== existing.url ? existing.title : input.title || existing.title,
          enabled: true,
          nextCheckAt: now,
          updatedAt: now,
        };
        await this.db.trackedPages.put(next);
        return { page: next, created: false, resumed: true, alreadyTracked: false };
      }
      const row: TrackedPageRecord = {
        url: input.url,
        title: input.title || input.url,
        domain: input.domain,
        intervalMinutes: input.intervalMinutes,
        scheduleMode: 'auto',
        effectiveIntervalMinutes: input.intervalMinutes,
        failureCount: 0,
        unchangedCheckCount: 0,
        recentChangeCount: 0,
        recentWindowStartAt: now,
        enabled: true,
        lastCheckedAt: 0,
        nextCheckAt: now,
        lastContentHash: '',
        lastContentText: '',
        lastStatus: 'never',
        lastError: '',
        changeCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      const id = await this.db.trackedPages.add(row);
      return { page: { ...row, id }, created: true, resumed: false, alreadyTracked: false };
    });
  }

  async deleteTrackedPage(id: number): Promise<void> {
    await this.db.transaction('rw', [this.db.trackedPages, this.db.pageUpdates, this.db.pageSnapshots], async () => {
      await this.db.trackedPages.delete(id);
      await this.db.pageUpdates.where('trackedPageId').equals(id).delete();
      await this.db.pageSnapshots.where('trackedPageId').equals(id).delete();
    });
  }

  async addPageSnapshot(input: Omit<PageSnapshotRecord, 'id'>): Promise<PageSnapshotRecord> {
    const row: PageSnapshotRecord = { ...input };
    row.id = await this.db.pageSnapshots.add(row);
    return row;
  }

  async getPageSnapshot(id?: number): Promise<PageSnapshotRecord | undefined> {
    if (!id) return undefined;
    return this.db.pageSnapshots.get(id);
  }

  async getLatestPageSnapshot(trackedPageId: number): Promise<PageSnapshotRecord | undefined> {
    const rows = await this.db.pageSnapshots.where('trackedPageId').equals(trackedPageId).toArray();
    rows.sort((a, b) => b.capturedAt - a.capturedAt || (b.id ?? 0) - (a.id ?? 0));
    return rows[0];
  }

  async prunePageSnapshots(trackedPageId: number, keep = 4): Promise<void> {
    const rows = await this.db.pageSnapshots.where('trackedPageId').equals(trackedPageId).toArray();
    if (rows.length <= keep) return;
    rows.sort((a, b) => b.capturedAt - a.capturedAt || (b.id ?? 0) - (a.id ?? 0));
    const staleIds = rows.slice(keep).map((row) => row.id!).filter(Boolean);
    if (staleIds.length) await this.db.pageSnapshots.bulkDelete(staleIds);
  }

  async getDueTrackedPages(now: number, limit = 5): Promise<TrackedPageRecord[]> {
    const due = await this.db.trackedPages
      .where('nextCheckAt')
      .belowOrEqual(now)
      .and((p) => p.enabled)
      .toArray();
    return due
      .sort((a, b) => a.nextCheckAt - b.nextCheckAt)
      .slice(0, limit);
  }

  async savePageUpdateAndTrackedPage(
    trackedRow: TrackedPageRecord,
    updateInput: Omit<PageUpdateRecord, 'id'>,
    snapshotInput?: Pick<PageSnapshotRecord, 'url' | 'title' | 'contentHash' | 'text' | 'capturedAt'>,
  ): Promise<PageUpdateRecord | null> {
    return this.db.transaction('rw', [this.db.trackedPages, this.db.pageUpdates, this.db.pageSnapshots], async () => {
      if (trackedRow.id === undefined) return null;
      const existing = await this.db.trackedPages.get(trackedRow.id);
      if (!existing) return null;
      await this.db.trackedPages.put(trackedRow);
      const row: PageUpdateRecord = { ...updateInput, read: false };
      if (snapshotInput && trackedRow.id !== undefined) {
        const snapshot: PageSnapshotRecord = { ...snapshotInput, trackedPageId: trackedRow.id };
        snapshot.id = await this.db.pageSnapshots.add(snapshot);
        row.afterSnapshotId = snapshot.id;

        const snapshots = await this.db.pageSnapshots.where('trackedPageId').equals(trackedRow.id).toArray();
        if (snapshots.length > 4) {
          snapshots.sort((a, b) => b.capturedAt - a.capturedAt || (b.id ?? 0) - (a.id ?? 0));
          await this.db.pageSnapshots.bulkDelete(snapshots.slice(4).map((r) => r.id!).filter(Boolean));
        }
      }
      row.id = await this.db.pageUpdates.add(row);
      const allForPage = await this.db.pageUpdates.where('trackedPageId').equals(updateInput.trackedPageId).toArray();
      if (allForPage.length > 20) {
        allForPage.sort((a, b) => b.changedAt - a.changedAt);
        await this.db.pageUpdates.bulkDelete(allForPage.slice(20).map((r) => r.id!).filter(Boolean));
      }
      return row;
    });
  }

  async listPageUpdates(limit = 40, unreadOnly = false): Promise<PageUpdateRecord[]> {
    const rows = await this.db.pageUpdates.orderBy('changedAt').reverse().toArray();
    return rows.filter((r) => !unreadOnly || !r.read).slice(0, limit);
  }

  async countUnreadUpdates(): Promise<number> {
    return this.db.pageUpdates.filter((r) => !r.read).count();
  }

  async countUnreadByTrackedPage(): Promise<Record<number, number>> {
    const rows = await this.db.pageUpdates.filter((r) => !r.read).toArray();
    const counts: Record<number, number> = {};
    for (const row of rows) counts[row.trackedPageId] = (counts[row.trackedPageId] ?? 0) + 1;
    return counts;
  }

  async markUpdatesRead(ids?: number[]): Promise<void> {
    await this.db.transaction('rw', this.db.pageUpdates, async () => {
      if (ids && ids.length) {
        for (const id of ids) await this.db.pageUpdates.update(id, { read: true });
      } else {
        await this.db.pageUpdates.toCollection().modify({ read: true });
      }
    });
  }

  async exportDiscoverBackup(): Promise<DiscoverBackup> {
    const [favorites, feeds, trackedPages] = await Promise.all([
      this.listFavorites(),
      this.listFeeds(),
      this.listTrackedPages(),
    ]);
    const stripId = <T extends { id?: number }>(row: T): Omit<T, 'id'> => {
      const { id: _id, ...rest } = row;
      return rest;
    };
    return {
      favorites: favorites.map((row) => stripId(row)),
      feeds: feeds.map((row) => stripId(row)),
      trackedPages: trackedPages.map((row) => stripId(row)),
    };
  }

  async mergeDiscoverBackup(discover: DiscoverBackup): Promise<{ favorites: number; feeds: number; trackedPages: number }> {
    return this.db.transaction('rw', [this.db.favorites, this.db.feeds, this.db.trackedPages], async () => {
      let favorites = 0;
      for (const item of discover.favorites) {
        const existing = await this.db.favorites.where('externalId').equals(item.externalId).first();
        await this.db.favorites.put({
          ...item,
          id: existing?.id,
          savedAt: Math.max(existing?.savedAt ?? 0, item.savedAt),
        });
        favorites += 1;
      }

      let feeds = 0;
      for (const item of discover.feeds) {
        const existing = await this.db.feeds.where('url').equals(item.url).first();
        await this.db.feeds.put({
          ...item,
          id: existing?.id,
          createdAt: existing?.createdAt ?? item.createdAt,
          updatedAt: Math.max(existing?.updatedAt ?? 0, item.updatedAt),
        });
        feeds += 1;
      }

      let trackedPages = 0;
      for (const item of discover.trackedPages) {
        const existing = await this.db.trackedPages.where('url').equals(item.url).first();
        await this.db.trackedPages.put({
          ...item,
          id: existing?.id,
          createdAt: existing?.createdAt ?? item.createdAt,
          updatedAt: Math.max(existing?.updatedAt ?? 0, item.updatedAt),
        });
        trackedPages += 1;
      }

      return { favorites, feeds, trackedPages };
    });
  }
}
