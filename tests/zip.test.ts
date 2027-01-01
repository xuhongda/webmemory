import { describe, expect, it } from 'vitest';
import { ZipReader, BlobReader, TextWriter } from '@zip.js/zip.js';
import { buildZipBackupBlob } from '../backup/zipBackup';
import { sha256Hex } from '../backup/checksum';
import type { HistoryRecord } from '../types';

describe('ZIP full backup', () => {
  it('creates a ZIP containing data, manifest, database info and valid checksum', async () => {
    const records: HistoryRecord[] = [
      { id: 1, url: 'https://example.com', title: 'Example', domain: 'example.com', firstVisitTime: 100, lastVisitTime: 200, visitCount: 3, createdAt: 100, updatedAt: 200 },
      { id: 2, url: 'https://vuejs.org', title: 'Vue.js', domain: 'vuejs.org', firstVisitTime: 150, lastVisitTime: 300, visitCount: 2, createdAt: 150, updatedAt: 300 },
    ];
    const now = new Date('2026-12-31T12:00:00.000Z');
    const { blob, manifest } = await buildZipBackupBlob({ records, settingsRecordCount: 4, fileName: 'test.zip', now });

    expect(blob.size).toBeGreaterThan(0);
    expect(blob.type).toContain('zip');
    const reader = new ZipReader(new BlobReader(blob));
    const entries = await reader.getEntries();
    const names = entries.map((entry) => entry.filename).sort();
    expect(names).toEqual(['data.json', 'database-info.json', 'manifest.json']);

    const readText = async (name: string) => {
      const entry = entries.find((item) => item.filename === name);
      if (!entry || entry.directory) throw new Error(`Missing file entry ${name}`);
      return entry.getData(new TextWriter());
    };

    const manifestJson = JSON.parse(await readText('manifest.json'));
    expect(manifestJson).toMatchObject({ app: 'WebMemory', backupVersion: 1, recordCount: 2, totalVisits: 5 });
    expect(manifestJson.databaseSchemaVersion).toBe(5);

    const dataText = await readText('data.json');
    expect(JSON.parse(dataText).records).toHaveLength(2);
    expect(await sha256Hex(dataText)).toBe(manifestJson.dataSha256);
    expect(manifest.dataSha256).toBe(manifestJson.dataSha256);

    const dbInfo = JSON.parse(await readText('database-info.json'));
    expect(dbInfo.tables.history.count).toBe(2);
    expect(dbInfo.tables.settings.count).toBe(4);
    expect(dbInfo.tables.topics.count).toBe(0);
    expect(dbInfo.tables.topicPages.count).toBe(0);
    expect(dbInfo.tables.digests.count).toBe(0);
    expect(dbInfo.tables.favorites.count).toBe(0);
    expect(dbInfo.tables.pageSnapshots.count).toBe(0);
    await reader.close();
  });

  it('embeds insights metadata and derived table counts in ZIP backups', async () => {
    const records: HistoryRecord[] = [
      { id: 1, url: 'https://example.com', title: 'Example', domain: 'example.com', firstVisitTime: 100, lastVisitTime: 200, visitCount: 3, createdAt: 100, updatedAt: 200, totalDwellMs: 9000, dailyDwellMs: { '2026-12-31': 9000 }, activeDays: 2, lastDwellDay: '2026-12-31' },
    ];
    const insights = {
      topicMeta: [
        { key: 'topic-1', keywords: ['example'], title: '示例主题', isCustomTitle: true, goalNote: '目标', status: 'active' as const },
      ],
      urlFeedback: { 'https://example.com': 'down' as const },
      dismissedTopicKeys: [],
    };
    const { blob } = await buildZipBackupBlob({
      records,
      settingsRecordCount: 3,
      fileName: 'with-insights.zip',
      insights,
      derivedTableCounts: { topics: 2, topicPages: 5, digests: 1 },
    });
    const reader = new ZipReader(new BlobReader(blob));
    const entries = await reader.getEntries();
    const readText = async (name: string) => {
      const entry = entries.find((item) => item.filename === name);
      if (!entry || entry.directory) throw new Error(`Missing file entry ${name}`);
      return entry.getData(new TextWriter());
    };
    const data = JSON.parse(await readText('data.json'));
    expect(data.insights).toEqual(insights);
    expect(data.records[0]).toMatchObject({
      totalDwellMs: 9000,
      dailyDwellMs: { '2026-12-31': 9000 },
      activeDays: 2,
      lastDwellDay: '2026-12-31',
    });
    const dbInfo = JSON.parse(await readText('database-info.json'));
    expect(dbInfo.tables.topics.count).toBe(2);
    expect(dbInfo.tables.topicPages.count).toBe(5);
    expect(dbInfo.tables.digests.count).toBe(1);
    await reader.close();
  });
});
