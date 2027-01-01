import 'fake-indexeddb/auto';
import { describe, expect, it, afterEach } from 'vitest';
import { buildZipBackupBlob } from '../backup/zipBackup';
import { sha256Hex } from '../backup/checksum';
import { validateAndPreviewImport } from '../backup/importValidator';
import { createServicesForDatabase, type HistoryService } from '../services/historyService';
import { ImportService } from '../services/importService';
import { InsightService } from '../services/insightService';
import { SettingsRepository } from '../database/settingsRepository';
import { WebMemoryDatabase } from '../database/db';
import type { HistoryInput, HistoryRecord, ImportPreview, ValidatedImport } from '../types';
import { ZipWriter, BlobWriter, TextReader, configure } from '@zip.js/zip.js';

configure({ useWebWorkers: false });

const dbs: WebMemoryDatabase[] = [];
afterEach(async () => {
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

function makeDbService(): { db: WebMemoryDatabase; service: HistoryService } {
  const db = new WebMemoryDatabase(`import-test-${Date.now()}-${Math.random()}`);
  dbs.push(db);
  const service = createServicesForDatabase(db);
  return { db, service };
}

const baseRecord: HistoryRecord = {
  id: 1,
  url: 'https://example.com/a',
  title: 'Example A',
  domain: 'example.com',
  firstVisitTime: 1700000000000,
  lastVisitTime: 1700000100000,
  visitCount: 3,
  createdAt: 1700000000000,
  updatedAt: 1700000100000,
};

async function makeBlobFile(content: BlobPart, name: string, type = 'application/json'): Promise<File> {
  return new File([content], name, { type });
}

describe('import validation and atomic recovery', () => {
  it('rejects invalid format, wrong app, unsupported version and mismatched recordCount', async () => {
    await expect(validateAndPreviewImport(await makeBlobFile('{broken', 'bad.json'))).rejects.toThrow('JSON');
    await expect(validateAndPreviewImport(await makeBlobFile(JSON.stringify({ app: 'Other', formatVersion: 1, schemaVersion: 2, recordCount: 0, records: [] }), 'other.json'))).rejects.toThrow('不属于 WebMemory');
    await expect(validateAndPreviewImport(await makeBlobFile(JSON.stringify({ app: 'WebMemory', formatVersion: 99, schemaVersion: 2, recordCount: 0, records: [] }), 'v99.json'))).rejects.toThrow('formatVersion');
    await expect(validateAndPreviewImport(await makeBlobFile(JSON.stringify({ app: 'WebMemory', formatVersion: 1, schemaVersion: 2, recordCount: 5, records: [baseRecord] }), 'mismatch.json'))).rejects.toThrow('不一致');
    await expect(validateAndPreviewImport(await makeBlobFile(JSON.stringify({ app: 'WebMemory', formatVersion: 1, schemaVersion: 999, recordCount: 0, records: [] }), 'schema999.json'))).rejects.toThrow('更高版本');
  });

  it('previews and deduplicates JSON while skipping invalid rows safely', async () => {
    const payload = {
      app: 'WebMemory',
      formatVersion: 1,
      schemaVersion: 1,
      recordCount: 3,
      exportedAt: '2026-12-01T00:00:00.000Z',
      records: [
        baseRecord,
        { ...baseRecord, title: 'Newer title', lastVisitTime: baseRecord.lastVisitTime + 500, visitCount: 8 },
        { url: 'javascript:alert(1)', lastVisitTime: 12345 },
      ],
    };
    const validated = await validateAndPreviewImport(await makeBlobFile(JSON.stringify(payload), 'ok.json'));
    expect(validated.preview).toMatchObject({ validRecordCount: 1, duplicateCount: 1, invalidRecordCount: 1, schemaVersion: 1 });
    expect(validated.records[0]).toMatchObject({ title: 'Newer title', visitCount: 8 });
  });

  it('verifies ZIP SHA-256 integrity and rejects tampered data', async () => {
    const { blob } = await buildZipBackupBlob({ records: [baseRecord], settingsRecordCount: 2, fileName: 'b.zip' });
    const goodFile = await makeBlobFile(blob, 'b.zip', 'application/zip');
    const good = await validateAndPreviewImport(goodFile, goodFile.name);
    expect(good.records).toHaveLength(1);

    const writer = new ZipWriter(new BlobWriter('application/zip'));
    await writer.add('data.json', new TextReader(JSON.stringify({
      app: 'WebMemory', formatVersion: 1, schemaVersion: 2, recordCount: 1, records: [baseRecord],
    })));
    await writer.add('manifest.json', new TextReader(JSON.stringify({
      app: 'WebMemory', backupVersion: 1, databaseSchemaVersion: 2, recordCount: 1, dataSha256: '0'.repeat(64), files: { data: 'data.json', databaseInfo: 'database-info.json' },
    })));
    const badZip = await writer.close();
    await expect(validateAndPreviewImport(new Blob([badZip as Blob]), 'bad.zip')).rejects.toThrow('SHA-256');
    expect(await sha256Hex('a')).not.toBe('0'.repeat(64));
  });

  it('preserves dwell fields and insights metadata through validation and commit', async () => {
    const payload = {
      app: 'WebMemory',
      formatVersion: 1,
      schemaVersion: 3,
      recordCount: 3,
      records: [
        {
          ...baseRecord,
          url: 'https://a.example/x',
          lastVisitTime: 1000,
          totalDwellMs: 5000,
          dailyDwellMs: { '2026-12-30': 5000 },
          activeDays: 2,
          lastDwellDay: '2026-12-30',
        },
        {
          ...baseRecord,
          url: 'https://a.example/x',
          lastVisitTime: 2000,
          totalDwellMs: 9000,
          dailyDwellMs: { '2026-12-30': 9000, '2026-12-31': 3000 },
          activeDays: 3,
          lastDwellDay: '2026-12-31',
        },
        {
          ...baseRecord,
          url: 'https://b.example/y',
          lastVisitTime: 1500,
          totalDwellMs: -1,
          dailyDwellMs: { 'bad-date': 1000, '2026-01-01': -5 },
          activeDays: 0,
          lastDwellDay: 'bad',
        },
      ],
      insights: {
        topicMeta: [
          { key: 'topic-a', keywords: ['a', '向量'], title: '主题 A', isCustomTitle: true, goalNote: '研究 A', status: 'paused' },
          { key: '', keywords: [] },
          { key: 'topic-b', keywords: ['b', 123], title: '', goalNote: 42, status: 'weird' },
        ],
        urlFeedback: { 'https://a.example/x': 'up', 'https://b.example/y': 'maybe', '': 'down' },
        dismissedTopicKeys: ['old', 'old', '', 7],
      },
    };
    const validated = await validateAndPreviewImport(await makeBlobFile(JSON.stringify(payload), 'dwell-insights.json'));
    expect(validated.records).toHaveLength(2);
    expect(validated.records[0]).toMatchObject({
      totalDwellMs: 9000,
      dailyDwellMs: { '2026-12-30': 9000, '2026-12-31': 3000 },
      activeDays: 3,
      lastDwellDay: '2026-12-31',
    });
    expect(validated.records[1]?.totalDwellMs).toBeUndefined();
    expect(validated.records[1]?.dailyDwellMs).toBeUndefined();
    expect(validated.records[1]?.activeDays).toBeUndefined();
    expect(validated.records[1]?.lastDwellDay).toBeUndefined();
    expect(validated.insights).toEqual({
      topicMeta: [
        expect.objectContaining({ key: 'topic-a', title: '主题 A', isCustomTitle: true, goalNote: '研究 A', status: 'paused' }),
        expect.objectContaining({ key: 'topic-b', keywords: ['b'], title: undefined, isCustomTitle: false, goalNote: '', status: 'active' }),
      ],
      urlFeedback: { 'https://a.example/x': 'up' },
      dismissedTopicKeys: ['old'],
    });

    const { db, service } = makeDbService();
    await service.upsertBatch([{ url: 'https://existing.example/z', title: 'Existing', lastVisitTime: 100, visitCount: 1 }]);
    const insights = new InsightService(db);
    const importSvc = new ImportService(service, insights);
    const imported = await importSvc.previewFile(await makeBlobFile(JSON.stringify(payload), 'dwell-insights.json'));
    expect(imported.insights?.topicMeta).toHaveLength(2);
    await importSvc.commit(imported, 'merge');
    expect((await service.getStats()).totalRecords).toBe(3);
    const settings = new SettingsRepository(db);
    expect(await settings.getValue('insightUrlFeedback', {})).toEqual({ 'https://a.example/x': 'up' });
    expect(await settings.getValue('dismissedInsightTopicKeys', [])).toEqual(['old']);
    expect(await settings.getValue('insightTopicMetaBackup', {})).toEqual({
      'topic-a': expect.objectContaining({ title: '主题 A', status: 'paused' }),
      'topic-b': expect.objectContaining({ key: 'topic-b' }),
    });
  });

  it('clears cached digests after merge import so insights reflect imported records', async () => {
    const { db, service } = makeDbService();
    const insights = new InsightService(db);
    const now = Date.now();
    await service.upsertBatch([{ url: 'https://example.com/a', title: 'Example A', lastVisitTime: now - 1000, visitCount: 1 }]);
    await insights.getDashboardData(true);
    expect(await db.digests.count()).toBe(1);
    const validated: ValidatedImport = {
      preview: {} as ImportPreview,
      records: [{ url: 'https://example.com/b', title: 'Example B', lastVisitTime: now - 500, visitCount: 1 }],
    };
    await new ImportService(service, insights).commit(validated, 'merge');
    expect(await db.digests.count()).toBe(0);
    const refreshed = await insights.getDashboardData(false);
    expect(refreshed.metrics.rawRecordCount).toBe(2);
  });

  it('supports merge and replace imports atomically and rolls back failed writes', async () => {
    const { db, service } = makeDbService();
    const importSvc = new ImportService(service);
    await service.upsertBatch([{ url: 'https://existing.com', title: 'Existing', lastVisitTime: 100, visitCount: 2 }]);

    const validRecords: HistoryInput[] = [
      { url: 'https://existing.com/', title: 'Trimmed variant', lastVisitTime: 300, visitCount: 5 },
      { url: 'https://existing.com', title: 'Existing updated', lastVisitTime: 400, visitCount: 6 },
      { url: 'https://new.com', title: 'New', lastVisitTime: 500, visitCount: 1 },
    ];
    const deduped: ValidatedImport = {
      preview: {} as ImportPreview,
      records: validRecords,
    };
    const mergeResult = await importSvc.commit(deduped, 'merge');
    expect((await service.getStats()).totalRecords).toBe(3);
    expect(mergeResult.merged).toBe(1);

    const originalBulkPut = db.history.bulkPut.bind(db.history);
    let calls = 0;
    db.history.bulkPut = (async (...args: Parameters<typeof originalBulkPut>) => {
      calls += 1;
      if (calls >= 1) throw new Error('Simulated storage quota failure');
      return originalBulkPut(...args);
    }) as typeof db.history.bulkPut;

    const beforeCount = (await service.getStats()).totalRecords;
    const largeBatch: HistoryInput[] = Array.from({ length: 1150 }, (_, i) => ({
      url: `https://replacement-${i}.example/page`,
      title: `Replacement ${i}`,
      lastVisitTime: 1000 + i,
      visitCount: 1,
    }));
    db.history.bulkPut = (async (...args: Parameters<typeof originalBulkPut>) => {
      calls += 1;
      if (calls >= 2) throw new Error('Simulated storage quota failure on chunk 2');
      return originalBulkPut(...args);
    }) as typeof db.history.bulkPut;

    await expect(service.importAtomic(largeBatch, 'replace')).rejects.toThrow('chunk 2');
    const afterItems = await service.list({ limit: 100 });
    expect(afterItems.total).toBe(beforeCount);
    expect(afterItems.items.some((item) => item.url === 'https://replacement-0.example/page')).toBe(false);

    db.history.bulkPut = originalBulkPut;
    await service.importAtomic([{ url: 'https://replacement-only.com', title: 'Replacement', lastVisitTime: 1000, visitCount: 1 }], 'replace');
    const replaced = await service.getAll();
    expect(replaced).toHaveLength(1);
    expect(replaced[0]?.url).toBe('https://replacement-only.com');
  });
});
