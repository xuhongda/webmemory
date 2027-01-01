import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { createServicesForDatabase, type HistoryService } from '../services/historyService';
import { createHistoryCollector, type HistorySource, type ImportProgress } from '../collectors/historyCollector';
import { dedupeSearchRecords, searchDedupeKey } from '../search/searchService';
import { isOperationCancelled } from '../utils/abort';
import type { HistoryRecord } from '../types';

const dbs: WebMemoryDatabase[] = [];
afterEach(async () => {
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

function makeService(): HistoryService {
  const db = new WebMemoryDatabase(`ux-fixes-${Date.now()}-${Math.random()}`);
  dbs.push(db);
  return createServicesForDatabase(db);
}

function items(count: number): Array<{ url: string; title: string; lastVisitTime: number; visitCount: number }> {
  const now = Date.now();
  return Array.from({ length: count }, (_, i) => ({
    url: `https://example.com/page-${i}`,
    title: `Page ${i}`,
    lastVisitTime: now - i * 1000,
    visitCount: 1,
  }));
}

describe('import progress and cancellation', () => {
  it('reports progress up to 100% and keeps the data', async () => {
    const service = makeService();
    const collector = createHistoryCollector({ search: async () => items(1500) } as HistorySource, service);
    const seen: ImportProgress[] = [];
    const summary = await collector.importBrowserHistory({ days: 7, onProgress: (p) => seen.push(p) });

    expect(summary.added).toBe(1500);
    expect(seen[0]?.phase).toBe('search');
    expect(seen.at(-1)?.percent).toBe(100);
    expect(seen.at(-1)?.phase).toBe('writing');
    expect((await service.getStats()).totalRecords).toBe(1500);
  });

  it('rolls back everything when cancelled mid-write', async () => {
    const service = makeService();
    const collector = createHistoryCollector({ search: async () => items(2500) } as HistorySource, service);
    const controller = new AbortController();
    let error: unknown;

    try {
      await collector.importBrowserHistory({
        days: 7,
        signal: controller.signal,
        onProgress: (p) => {
          // 第一批写入完成后取消，验证整个事务回滚。
          if (p.phase === 'writing' && p.processed > 0) controller.abort();
        },
      });
    } catch (err) {
      error = err;
    }

    expect(isOperationCancelled(error)).toBe(true);
    expect((await service.getStats()).totalRecords).toBe(0);
  });

  it('passes the chosen range to the browser history query', async () => {
    const service = makeService();
    let startTime: number | undefined;
    const collector = createHistoryCollector({
      search: async (options) => { startTime = options.startTime; return []; },
    } as HistorySource, service);

    await collector.importBrowserHistory({ days: 7 });
    const expected = Date.now() - 7 * 86_400_000;
    expect(Math.abs((startTime ?? 0) - expected)).toBeLessThan(5000);

    await collector.importBrowserHistory({ days: null });
    expect(startTime).toBe(0);
  });
});

describe('filtered delete and undo', () => {
  const base = { createdAt: 1, updatedAt: 1, visitCount: 2, firstVisitTime: 1000 } as const;

  it('deletes by domain and can restore the exact record', async () => {
    const service = makeService();
    await service.upsertBatch([
      { ...base, url: 'https://keep.com/a', title: 'Keep', domain: 'keep.com', lastVisitTime: 2000, totalDwellMs: 4321 },
      { ...base, url: 'https://drop.com/a', title: 'Drop', domain: 'drop.com', lastVisitTime: 2000 },
      { ...base, url: 'https://drop.com/b', title: 'Drop B', domain: 'drop.com', lastVisitTime: 2000 },
    ]);

    const [snapshot] = await service.list({ domain: 'drop.com', limit: 1 }).then((r) => r.items);
    expect(snapshot).toBeTruthy();

    expect(await service.deleteByQuery({ domain: 'drop.com' })).toBe(2);
    expect((await service.getStats()).totalRecords).toBe(1);

    await service.restoreRecords([snapshot!]);
    const restored = await service.list({ domain: 'drop.com', limit: 10 });
    expect(restored.total).toBe(1);
    expect(restored.items[0]?.url).toBe(snapshot!.url);
  });

  it('deletes by date range only', async () => {
    const service = makeService();
    const now = Date.now();
    await service.upsertBatch([
      { ...base, url: 'https://old.com/a', title: 'Old', domain: 'old.com', lastVisitTime: now - 30 * 86_400_000 },
      { ...base, url: 'https://new.com/a', title: 'New', domain: 'new.com', lastVisitTime: now },
    ]);

    const deleted = await service.deleteByQuery({ endTime: now - 10 * 86_400_000 });
    expect(deleted).toBe(1);
    const remaining = await service.list();
    expect(remaining.items.map((r) => r.domain)).toEqual(['new.com']);
  });
});

describe('search result dedupe', () => {
  const base: Omit<HistoryRecord, 'url' | 'title' | 'domain'> = {
    id: 1,
    firstVisitTime: 1000,
    lastVisitTime: 1000,
    visitCount: 1,
    createdAt: 1,
    updatedAt: 1,
  };

  it('collapses utm variants into one row and sums visits', () => {
    const records: HistoryRecord[] = [
      { ...base, url: 'https://milvus.io/doc', title: 'Milvus', domain: 'milvus.io', visitCount: 5 },
      { ...base, url: 'https://milvus.io/doc?utm_source=twitter', title: 'Milvus', domain: 'milvus.io', visitCount: 1 },
      { ...base, url: 'https://milvus.io/doc?utm_medium=email&utm_campaign=weekly', title: 'Milvus', domain: 'milvus.io', visitCount: 2 },
    ];

    const deduped = dedupeSearchRecords(records);
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.variants).toBe(3);
    expect(deduped[0]?.visitCount).toBe(8);
    expect(deduped[0]?.url).toBe('https://milvus.io/doc');
  });

  it('keeps meaningful query params such as ref apart', () => {
    const deduped = dedupeSearchRecords([
      { ...base, url: 'https://example.com/post', title: 'Post', domain: 'example.com' },
      { ...base, url: 'https://example.com/post?ref=weekly', title: 'Post', domain: 'example.com' },
    ]);
    expect(deduped).toHaveLength(2);
  });

  it('folds the same search-engine query and keeps different queries apart', () => {
    const records: HistoryRecord[] = [
      { ...base, url: 'https://www.google.com/search?q=milvus+recall', title: 'Google', domain: 'google.com' },
      { ...base, url: 'https://www.google.com/search?q=milvus+recall&num=10&start=0', title: 'Google', domain: 'google.com' },
      { ...base, url: 'https://www.google.com/search?q=milvus+index', title: 'Google', domain: 'google.com' },
    ];

    const deduped = dedupeSearchRecords(records);
    expect(deduped).toHaveLength(2);
    expect(deduped[0]?.variants).toBe(2);
    expect(searchDedupeKey('https://www.google.com/search?q=milvus+recall')).toBe(
      searchDedupeKey('https://www.google.com/search?q=MILVUS+RECALL&start=2'),
    );
  });
});
