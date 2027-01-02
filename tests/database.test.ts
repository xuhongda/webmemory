import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';
import { DATABASE_NAME, WebMemoryDatabase } from '../database/db';
import { HistoryRepository } from '../database/historyRepository';
import { SettingsRepository } from '../database/settingsRepository';
import { createServicesForDatabase } from '../services/historyService';

let counter = 0;
const openDatabases: WebMemoryDatabase[] = [];
function makeDb() {
  const db = new WebMemoryDatabase(`WebMemoryTest_${Date.now()}_${counter++}`);
  openDatabases.push(db);
  return db;
}

afterEach(async () => {
  await Promise.all(openDatabases.splice(0).map((db) => db.delete()));
});

describe('Dexie database and service layer', () => {
  it('creates versioned schema and required indexes', async () => {
    const db = makeDb();
    await db.open();
    expect(db.verno).toBe(6);
    expect(db.history.schema.indexes.map((index) => index.name)).toEqual(
      expect.arrayContaining(['url', 'domain', 'lastVisitTime', 'visitCount']),
    );
    expect(db.settings.schema.indexes.some((index) => index.name === 'key' && index.unique)).toBe(true);
  });

  it('upserts and merges repeated URLs without duplicates', async () => {
    const db = makeDb();
    const service = createServicesForDatabase(db);
    await service.upsertBatch([
      { url: 'https://example.com/a', title: 'Old title', lastVisitTime: 1000, visitCount: 2 },
    ]);
    await service.upsertBatch([
      { url: 'https://example.com/a', title: 'New title', lastVisitTime: 2000, visitCount: 4 },
      { url: 'https://example.com/b', title: 'B', lastVisitTime: 1500, visitCount: 1 },
    ]);
    const result = await service.list({ sortBy: 'lastVisitTime', sortDirection: 'desc' });
    expect(result.total).toBe(2);
    expect(result.items[0]).toMatchObject({ url: 'https://example.com/a', title: 'New title', visitCount: 4, firstVisitTime: 1000 });
  });

  it('filters, pages and deletes records through service layer', async () => {
    const db = makeDb();
    const service = createServicesForDatabase(db);
    await service.upsertBatch([
      { url: 'https://a.com/1', domain: 'a.com', lastVisitTime: 100 },
      { url: 'https://a.com/2', domain: 'a.com', lastVisitTime: 200 },
      { url: 'https://b.com/1', domain: 'b.com', lastVisitTime: 300 },
    ]);
    const page = await service.list({ domain: 'a.com', limit: 1, offset: 1 });
    expect(page.total).toBe(2);
    expect(page.items[0]?.url).toBe('https://a.com/1');
    const deleted = await service.deleteByIds([page.items[0]!.id!, 99999]);
    expect(deleted).toBe(1);
    expect((await service.getStats()).totalRecords).toBe(2);
  });

  it('persists settings and deduplicates setting keys', async () => {
    const db = makeDb();
    const repo = new SettingsRepository(db);
    await repo.updateAppSettings({ excludedDomains: ['Example.com', 'example.com'] });
    await repo.setValue('custom', { enabled: true });
    await repo.setValue('custom', { enabled: false });
    expect((await repo.getAppSettings()).excludedDomains).toEqual(['example.com']);
    expect(await repo.getValue('custom', null)).toEqual({ enabled: false });
    expect(await db.settings.count()).toBeLessThan(10);
  });

  it('merges dwell fields with max semantics and records dwell on local day keys', async () => {
    const db = makeDb();
    const service = createServicesForDatabase(db);
    await service.upsertBatch([
      {
        url: 'https://example.com/a',
        title: 'A',
        lastVisitTime: 1000,
        visitCount: 1,
        totalDwellMs: 5000,
        dailyDwellMs: { '2026-12-30': 5000 },
        activeDays: 2,
        lastDwellDay: '2026-12-30',
      },
    ]);
    await service.upsertBatch([
      {
        url: 'https://example.com/a',
        title: 'A2',
        lastVisitTime: 2000,
        visitCount: 2,
        totalDwellMs: 3000,
        dailyDwellMs: { '2026-12-30': 3000, '2026-12-31': 3000 },
        activeDays: 3,
        lastDwellDay: '2026-11-01',
      },
    ]);
    const [record] = (await service.list({ limit: 1 })).items;
    expect(record).toMatchObject({
      totalDwellMs: 5000,
      dailyDwellMs: { '2026-12-30': 5000, '2026-12-31': 3000 },
      activeDays: 3,
      lastDwellDay: '2026-12-30',
    });

    const localEvening = new Date(2026, 0, 5, 23, 30, 0).getTime();
    await db.history.put({
      ...record!,
      totalDwellMs: undefined,
      dailyDwellMs: undefined,
      activeDays: undefined,
      lastDwellDay: undefined,
    });
    expect(await service.repository.addDwellTime('https://example.com/a', 12_000, localEvening)).toBe(true);
    const [updated] = (await service.list({ limit: 1 })).items;
    expect(updated?.totalDwellMs).toBe(12_000);
    expect(updated?.dailyDwellMs).toEqual({ '2026-01-05': 12_000 });
    expect(updated?.lastDwellDay).toBe('2026-01-05');
    expect(updated?.activeDays).toBe(1);

    await db.digests.put({ type: 'daily', periodKey: '2026-01-05', summary: 's', insightJson: '{}', createdAt: 1 });
    await service.deleteByIds([updated!.id!]);
    expect(await db.digests.count()).toBe(0);
  });

  it('supports schema v1/v2 to v5 additive upgrade preserving data', async () => {
    const name = `${DATABASE_NAME}_upgrade_${Date.now()}`;
    const v2 = new Dexie(name);
    v2.version(1).stores({ history: '++id, &url, domain, lastVisitTime', settings: '++id, &key' });
    v2.version(2).stores({
      history: '++id, &url, domain, lastVisitTime, firstVisitTime, visitCount, [domain+lastVisitTime]',
      settings: '++id, &key',
    });
    await v2.open();
    await v2.table('history').add({
      url: 'https://legacy.example.com/',
      title: 'Legacy',
      domain: 'legacy.example.com',
      firstVisitTime: 100,
      lastVisitTime: 100,
      visitCount: 1,
      createdAt: 100,
      updatedAt: 100,
    });
    v2.close();

    const upgraded = new WebMemoryDatabase(name);
    await upgraded.open();
    expect(upgraded.verno).toBe(6);
    expect(await upgraded.history.count()).toBe(1);
    expect(await upgraded.topics.count()).toBe(0);
    expect(await upgraded.topicPages.count()).toBe(0);
    expect(await upgraded.digests.count()).toBe(0);
    expect(await upgraded.favorites.count()).toBe(0);
    expect(await upgraded.pageSnapshots.count()).toBe(0);
    upgraded.close();
  });
});
