import { type Table } from 'dexie';
import type {
  HistoryInput,
  HistoryQuery,
  HistoryRecord,
  HistoryStats,
  ImportMode,
  ImportResult,
  PagedResult,
} from '../types';
import { getDomainFromUrl, isDomainExcluded, isSupportedWebUrl, normalizeTitle } from '../utils/url';
import { getLocalDayKey, getLocalDayStart } from '../utils/date';
import { DATABASE_NAME, DATABASE_SCHEMA_VERSION, database, type WebMemoryDatabase } from './db';

const CHUNK_SIZE = 1000;
const MAX_PAGE_SIZE = 500;

export type NormalizedHistoryInput = Required<
  Pick<HistoryInput, 'url' | 'title' | 'domain' | 'firstVisitTime' | 'lastVisitTime' | 'visitCount'>
> &
  Pick<HistoryInput, 'totalDwellMs' | 'activeDays' | 'lastDwellDay'>;

const LOCAL_DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

function normalizeDwellFields(
  input: Pick<HistoryInput, 'totalDwellMs' | 'activeDays' | 'lastDwellDay'>,
): Pick<HistoryInput, 'totalDwellMs' | 'activeDays' | 'lastDwellDay'> {
  const result: Pick<HistoryInput, 'totalDwellMs' | 'activeDays' | 'lastDwellDay'> = {};
  if (typeof input.totalDwellMs === 'number' && Number.isFinite(input.totalDwellMs) && input.totalDwellMs > 0) {
    result.totalDwellMs = Math.round(input.totalDwellMs);
  }
  if (typeof input.activeDays === 'number' && Number.isFinite(input.activeDays) && input.activeDays >= 1) {
    result.activeDays = Math.round(input.activeDays);
  }
  if (typeof input.lastDwellDay === 'string' && LOCAL_DAY_KEY.test(input.lastDwellDay)) {
    result.lastDwellDay = input.lastDwellDay;
  }
  return result;
}

export function mergeDwellFields(
  base: Pick<HistoryInput, 'totalDwellMs' | 'activeDays' | 'lastDwellDay'>,
  incoming: Pick<HistoryInput, 'totalDwellMs' | 'activeDays' | 'lastDwellDay'>,
): Pick<HistoryInput, 'totalDwellMs' | 'activeDays' | 'lastDwellDay'> {
  const merged: Pick<HistoryInput, 'totalDwellMs' | 'activeDays' | 'lastDwellDay'> = {};
  const dwell = Math.max(base.totalDwellMs ?? 0, incoming.totalDwellMs ?? 0);
  if (dwell > 0) merged.totalDwellMs = dwell;
  const days = Math.max(base.activeDays ?? 0, incoming.activeDays ?? 0);
  if (days > 0) merged.activeDays = days;
  const lastDay = [base.lastDwellDay, incoming.lastDwellDay]
    .filter((item): item is string => Boolean(item))
    .sort()
    .at(-1);
  if (lastDay) merged.lastDwellDay = lastDay;
  return merged;
}

export function normalizeHistoryInput(input: HistoryInput): NormalizedHistoryInput | null {
  if (!isSupportedWebUrl(input.url)) return null;
  const now = Date.now();
  const lastVisitTime =
    typeof input.lastVisitTime === 'number' && Number.isFinite(input.lastVisitTime) && input.lastVisitTime > 0
      ? input.lastVisitTime
      : now;
  const firstVisitTime =
    typeof input.firstVisitTime === 'number' && Number.isFinite(input.firstVisitTime) && input.firstVisitTime > 0
      ? Math.min(input.firstVisitTime, lastVisitTime)
      : lastVisitTime;
  return {
    url: input.url.trim(),
    title: normalizeTitle(input.title, input.url.trim()),
    domain: input.domain?.trim().toLowerCase() || getDomainFromUrl(input.url.trim()),
    firstVisitTime,
    lastVisitTime,
    visitCount: Number.isFinite(input.visitCount) ? Math.max(1, Math.round(input.visitCount!)) : 1,
    ...normalizeDwellFields(input),
  };
}

export function mergeHistoryRecord(existing: HistoryRecord, incoming: HistoryInput, now = Date.now()): HistoryRecord {
  const normalized = normalizeHistoryInput(incoming)!;
  const preferredTitle =
    normalized.title && normalized.title !== normalized.url ? normalized.title : existing.title || normalized.title;
  const merged: HistoryRecord = {
    ...existing,
    title: preferredTitle,
    domain: normalized.domain || existing.domain,
    firstVisitTime: Math.min(existing.firstVisitTime, normalized.firstVisitTime),
    lastVisitTime: Math.max(existing.lastVisitTime, normalized.lastVisitTime),
    visitCount: Math.max(existing.visitCount, normalized.visitCount),
    updatedAt: now,
  };
  const dwell = mergeDwellFields(existing, normalized);
  if (dwell.totalDwellMs !== undefined) merged.totalDwellMs = dwell.totalDwellMs;
  if (dwell.activeDays !== undefined) merged.activeDays = dwell.activeDays;
  if (dwell.lastDwellDay !== undefined) merged.lastDwellDay = dwell.lastDwellDay;
  return merged;
}

function dedupeInputs(records: HistoryInput[]): { valid: NormalizedHistoryInput[]; invalidCount: number } {
  const map = new Map<string, NormalizedHistoryInput>();
  let invalidCount = 0;
  for (const item of records) {
    const normalized = normalizeHistoryInput(item);
    if (!normalized) {
      invalidCount += 1;
      continue;
    }
    const existing = map.get(normalized.url);
    if (!existing) {
      map.set(normalized.url, normalized);
    } else {
      map.set(normalized.url, {
        ...normalized,
        ...mergeDwellFields(existing, normalized),
        title: normalized.title !== normalized.url ? normalized.title : existing.title,
        firstVisitTime: Math.min(existing.firstVisitTime!, normalized.firstVisitTime!),
        lastVisitTime: Math.max(existing.lastVisitTime!, normalized.lastVisitTime!),
        visitCount: Math.max(existing.visitCount!, normalized.visitCount!),
      });
    }
  }
  return { valid: Array.from(map.values()), invalidCount };
}

export class HistoryRepository {
  constructor(private readonly db: WebMemoryDatabase = database) {}

  private get table(): Table<HistoryRecord, number> {
    return this.db.history;
  }

  async upsertBatch(records: HistoryInput[]): Promise<{ added: number; updated: number }> {
    const { valid } = dedupeInputs(records);
    if (valid.length === 0) return { added: 0, updated: 0 };
    let added = 0;
    let updated = 0;
    const now = Date.now();

    await this.db.transaction('rw', this.db.history, async () => {
      for (let start = 0; start < valid.length; start += CHUNK_SIZE) {
        const chunk = valid.slice(start, start + CHUNK_SIZE);
        const existingRows = (
          await Promise.all(chunk.map((item) => this.table.where('url').equals(item.url).first()))
        ).filter((row): row is HistoryRecord => Boolean(row));
        const existingMap = new Map<string, HistoryRecord>();
        for (const row of existingRows) existingMap.set(row.url, row);

        const toPut: HistoryRecord[] = chunk.map((item) => {
          const existing = existingMap.get(item.url);
          if (existing) {
            updated += 1;
            return mergeHistoryRecord(existing, item, now);
          }
          added += 1;
          return {
            ...item,
            firstVisitTime: item.firstVisitTime!,
            lastVisitTime: item.lastVisitTime!,
            visitCount: item.visitCount!,
            createdAt: now,
            updatedAt: now,
          };
        });
        await this.table.bulkPut(toPut);
      }
    });
    return { added, updated };
  }

  async getSettingsAdapter() {
    return this.db;
  }

  async query(query: HistoryQuery = {}): Promise<PagedResult<HistoryRecord>> {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), MAX_PAGE_SIZE);
    const offset = Math.max(query.offset ?? 0, 0);
    const sortBy = query.sortBy ?? 'lastVisitTime';
    const direction = query.sortDirection ?? 'desc';
    const hasFilter = Boolean(query.domain || query.startTime !== undefined || query.endTime !== undefined);

    const matches = (item: HistoryRecord) =>
      (!query.domain || item.domain === query.domain) &&
      (query.startTime === undefined || item.lastVisitTime >= query.startTime) &&
      (query.endTime === undefined || item.lastVisitTime <= query.endTime);

    if (!hasFilter) {
      let collection = this.table.orderBy(sortBy);
      if (direction === 'desc') collection = collection.reverse();
      const [total, items] = await Promise.all([
        collection.count(),
        collection.offset(offset).limit(limit).toArray(),
      ]);
      return { items, total, hasMore: offset + items.length < total };
    }

    let collection = this.table.orderBy(sortBy);
    if (direction === 'desc') collection = collection.reverse();
    const filtered = collection.filter(matches);
    const [total, items] = await Promise.all([filtered.count(), filtered.offset(offset).limit(limit).toArray()]);
    return { items, total, hasMore: offset + items.length < total };
  }

  async getByIds(ids: number[]): Promise<HistoryRecord[]> {
    const rows = await this.table.bulkGet(ids);
    return rows.filter((row): row is HistoryRecord => Boolean(row));
  }

  async getAll(): Promise<HistoryRecord[]> {
    return this.table.orderBy('lastVisitTime').reverse().toArray();
  }

  async getRecentSince(sinceTs: number, maxRecords = 30_000): Promise<HistoryRecord[]> {
    return this.table.where('lastVisitTime').aboveOrEqual(sinceTs).reverse().limit(maxRecords).toArray();
  }

  async addDwellTime(url: string, deltaMs: number, at = Date.now()): Promise<boolean> {
    if (!Number.isFinite(deltaMs) || deltaMs < 1000) return false;
    const boundedDelta = Math.min(deltaMs, 120_000);
    const dayKey = getLocalDayKey(at);
    const noHash = url.split('#')[0] ?? url;
    return this.db.transaction('rw', this.db.history, async () => {
      let existing = await this.table.where('url').equals(url).first();
      if (!existing && noHash !== url) {
        existing = await this.table.where('url').equals(noHash).first();
      }
      if (!existing) return false;
      const prevDays = existing.activeDays ?? 1;
      const nextDays = existing.lastDwellDay && existing.lastDwellDay !== dayKey ? prevDays + 1 : prevDays;
      await this.table.put({
        ...existing,
        totalDwellMs: (existing.totalDwellMs ?? 0) + Math.round(boundedDelta),
        activeDays: nextDays,
        lastDwellDay: dayKey,
        updatedAt: at,
      });
      return true;
    });
  }

  async iterateAll(onBatch: (records: HistoryRecord[], processed: number) => Promise<void> | void, batchSize = 2000): Promise<number> {
    let lastKey: number | undefined;
    let processed = 0;
    while (true) {
      const page = lastKey === undefined
        ? await this.table.orderBy('id').limit(batchSize).toArray()
        : await this.table.where('id').above(lastKey).limit(batchSize).toArray();
      if (page.length === 0) break;
      processed += page.length;
      await onBatch(page, processed);
      lastKey = page[page.length - 1]?.id;
      if (page.length < batchSize) break;
    }
    return processed;
  }

  async getDomains(): Promise<string[]> {
    const keys = await this.table.orderBy('domain').uniqueKeys();
    return keys.map(String).sort((a, b) => a.localeCompare(b));
  }

  async getDomainSummary(limit = 8): Promise<Array<{ domain: string; count: number }>> {
    const counts = new Map<string, number>();
    await this.table.orderBy('domain').each((record) => {
      counts.set(record.domain, (counts.get(record.domain) ?? 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([domain, count]) => ({ domain, count }))
      .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain))
      .slice(0, limit);
  }

  async countByUrls(urls: string[]): Promise<number> {
    const uniqueUrls = Array.from(new Set(urls));
    if (uniqueUrls.length > 100_000) {
      const keys = await this.table.orderBy('url').uniqueKeys();
      const existing = new Set(keys.map(String));
      return uniqueUrls.reduce((sum, url) => sum + (existing.has(url) ? 1 : 0), 0);
    }
    let count = 0;
    for (let start = 0; start < uniqueUrls.length; start += CHUNK_SIZE) {
      const rows = await Promise.all(
        uniqueUrls.slice(start, start + CHUNK_SIZE).map((url) => this.table.where('url').equals(url).primaryKeys()),
      );
      count += rows.reduce((sum, keys) => sum + keys.length, 0);
    }
    return count;
  }

  async deleteByIds(ids: number[]): Promise<number> {
    if (ids.length === 0) return 0;
    const unique = Array.from(new Set(ids));
    const foundIds = unique.filter((id) => Number.isInteger(id) && id > 0);
    const existing = await this.table.bulkGet(foundIds);
    const validIds = existing.filter((row): row is HistoryRecord => Boolean(row?.id)).map((row) => row.id!);
    if (validIds.length === 0) return 0;
    // Derived insight snapshots reference deleted pages, so force a rebuild on next read.
    await this.db.transaction('rw', [this.table, this.db.digests], async () => {
      await this.table.bulkDelete(validIds);
      await this.db.digests.clear();
    });
    return validIds.length;
  }

  async clearAll(): Promise<void> {
    await this.db.transaction('rw', [this.db.history, this.db.topics, this.db.topicPages, this.db.digests, this.db.recommendations], async () => {
      await this.table.clear();
      await this.db.topics.clear();
      await this.db.topicPages.clear();
      await this.db.digests.clear();
      await this.db.recommendations.clear();
    });
  }

  async importAtomic(
    records: HistoryInput[],
    mode: ImportMode,
    excludedDomains: readonly string[] = [],
  ): Promise<ImportResult> {
    const { valid, invalidCount } = dedupeInputs(records);
    const filtered = excludedDomains.length
      ? valid.filter((item) => !isDomainExcluded(item.domain!, excludedDomains))
      : valid;
    const skippedByRule = valid.length - filtered.length;
    const skipped = invalidCount + skippedByRule;
    const now = Date.now();

    let imported = 0;
    let merged = 0;
    await this.db.transaction('rw', [this.db.history, this.db.topics, this.db.topicPages, this.db.digests, this.db.recommendations], async () => {
      if (mode === 'replace') {
        await this.table.clear();
        await this.db.topics.clear();
        await this.db.topicPages.clear();
        await this.db.digests.clear();
        await this.db.recommendations.clear();
      }
      for (let start = 0; start < filtered.length; start += CHUNK_SIZE) {
        const chunk = filtered.slice(start, start + CHUNK_SIZE);
        const existingRows = (
          await Promise.all(chunk.map((item) => this.table.where('url').equals(item.url).first()))
        ).filter((row): row is HistoryRecord => Boolean(row));
        const existingMap = new Map<string, HistoryRecord>();
        for (const row of existingRows) existingMap.set(row.url, row);
        const toPut: HistoryRecord[] = [];

        for (const item of chunk) {
          const existing = existingMap.get(item.url);
          if (existing) {
            merged += 1;
            toPut.push(mergeHistoryRecord(existing, item, now));
          } else {
            imported += 1;
            toPut.push({
              ...item,
              firstVisitTime: item.firstVisitTime!,
              lastVisitTime: item.lastVisitTime!,
              visitCount: item.visitCount!,
              createdAt: now,
              updatedAt: now,
            });
          }
        }
        await this.table.bulkPut(toPut);
      }
      // Merged records may be older than the cached digest, so invalidate derived insight snapshots.
      await this.db.digests.clear();
    });
    return { imported, merged, skipped, mode };
  }

  async getStats(): Promise<HistoryStats> {
    const todayStart = getLocalDayStart(Date.now());
    const computeTotalVisits = async () => {
      let sum = 0;
      await this.table.toCollection().each((record) => {
        sum += record.visitCount;
      });
      return sum;
    };
    const [totalRecords, domainKeys, todayRecords, totalVisits] = await Promise.all([
      this.table.count(),
      this.table.orderBy('domain').uniqueKeys(),
      this.table.where('lastVisitTime').aboveOrEqual(todayStart).count(),
      computeTotalVisits(),
    ]);
    let databaseSizeBytes: number | null = null;
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
        const estimate = await navigator.storage.estimate();
        databaseSizeBytes = estimate.usage ?? null;
      }
    } catch {
      databaseSizeBytes = null;
    }
    return {
      totalRecords,
      totalVisits,
      todayRecords,
      domainCount: domainKeys.length,
      databaseSizeBytes,
    };
  }

  getDatabaseInfo() {
    return { databaseName: DATABASE_NAME, schemaVersion: DATABASE_SCHEMA_VERSION, tables: ['history', 'settings', 'topics', 'topicPages', 'digests', 'feeds', 'recommendations', 'trackedPages', 'pageUpdates', 'favorites', 'pageSnapshots'] };
  }
}
