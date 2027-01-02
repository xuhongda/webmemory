import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { ZipReader, BlobReader, TextWriter } from '@zip.js/zip.js';
import { WebMemoryDatabase } from '../database/db';
import { DiscoveryRepository } from '../database/discoveryRepository';
import { createServicesForDatabase } from '../services/historyService';
import { InsightService } from '../services/insightService';
import { ImportService } from '../services/importService';
import { buildJsonExportBlob } from '../backup/jsonExport';
import { buildZipBackupBlob } from '../backup/zipBackup';
import {
  MAX_DISCOVER_FAVORITES,
  MAX_DISCOVER_FEEDS,
  MAX_DISCOVER_TRACKED_PAGES,
  parseDiscoverBackup,
  validateAndPreviewImport,
} from '../backup/importValidator';
import type { HistoryRecord } from '../types';

let seq = 0;
const dbs: WebMemoryDatabase[] = [];
function makeDb() {
  const db = new WebMemoryDatabase(`DiscoverBackup_${Date.now()}_${seq++}`);
  dbs.push(db);
  return db;
}

afterEach(async () => {
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

const baseRecord: HistoryRecord = {
  id: 1,
  url: 'https://example.com/a',
  title: 'Example A',
  domain: 'example.com',
  firstVisitTime: 1700000000000,
  lastVisitTime: 1700000100000,
  visitCount: 2,
  createdAt: 1700000000000,
  updatedAt: 1700000100000,
};

function makeFile(content: BlobPart, name: string, type = 'application/json'): File {
  return new File([content], name, { type });
}

function payload(overrides: Record<string, unknown>): string {
  return JSON.stringify({
    app: 'WebMemory',
    formatVersion: 1,
    schemaVersion: 5,
    recordCount: 0,
    records: [],
    ...overrides,
  });
}

describe('Discover data export and ZIP database info', () => {
  it('includes favorites, feeds and tracked pages in JSON/ZIP backups and strips internal ids', async () => {
    const db = makeDb();
    const repo = new DiscoveryRepository(db);
    const now = Date.now();
    await repo.setFavorite(
      {
        externalId: 'fav_1',
        url: 'https://example.com/fav',
        title: '收藏文章',
        summary: '摘要',
        sourceTitle: '示例站',
        sourceDomain: 'example.com',
        publishedAt: now - 1000,
        sourceType: 'rss',
        matchedTopicTitle: '向量数据库',
      },
      true,
    );
    await repo.upsertFeed({
      url: 'https://feeds.example.com/feed.xml',
      siteUrl: 'https://feeds.example.com',
      title: '订阅源',
      domain: 'feeds.example.com',
      sourceType: 'custom',
      enabled: true,
      lastFetchedAt: now,
      lastStatus: 'ok',
      lastError: '',
      itemCount: 2,
      intervalMinutes: 60,
    });
    await repo.putTrackedPage({
      url: 'https://example.com/watch',
      title: '关注页面',
      domain: 'example.com',
      intervalMinutes: 60,
      enabled: true,
      lastCheckedAt: now,
      nextCheckAt: now + 60_000,
      lastContentHash: 'hash1',
      lastContentText: '页面正文',
      lastStatus: 'ok',
      changeCount: 0,
    });

    const discover = await repo.exportDiscoverBackup();
    expect(discover.favorites).toHaveLength(1);
    expect(discover.feeds).toHaveLength(1);
    expect(discover.trackedPages).toHaveLength(1);
    expect('id' in discover.favorites[0]!).toBe(false);
    expect('id' in discover.feeds[0]!).toBe(false);
    expect('id' in discover.trackedPages[0]!).toBe(false);

    const jsonArtifact = await buildJsonExportBlob([baseRecord], undefined, new Date('2027-01-01T00:00:00.000Z'), undefined, discover);
    const parsed = JSON.parse(await jsonArtifact.blob.text());
    expect(parsed.schemaVersion).toBe(6);
    expect(parsed.discover).toEqual(discover);
    expect(parsed.records).toHaveLength(1);

    const { blob } = await buildZipBackupBlob({
      records: [baseRecord],
      settingsRecordCount: 1,
      fileName: 'discover.zip',
      discover,
      derivedTableCounts: {
        topics: 0,
        topicPages: 0,
        digests: 0,
        feeds: 1,
        recommendations: 3,
        trackedPages: 1,
        pageUpdates: 2,
        favorites: 1,
        pageSnapshots: 4,
      },
    });
    const reader = new ZipReader(new BlobReader(blob));
    const entries = await reader.getEntries();
    const readText = async (name: string) => {
      const entry = entries.find((item) => item.filename === name);
      if (!entry || entry.directory) throw new Error(`Missing ${name}`);
      return entry.getData(new TextWriter());
    };
    const data = JSON.parse(await readText('data.json'));
    expect(data.discover).toEqual(discover);
    const dbInfo = JSON.parse(await readText('database-info.json'));
    expect(dbInfo.schemaVersion).toBe(6);
    expect(dbInfo.tables.favorites.count).toBe(1);
    expect(dbInfo.tables.feeds.count).toBe(1);
    expect(dbInfo.tables.trackedPages.count).toBe(1);
    expect(dbInfo.tables.pageSnapshots.count).toBe(4);
    expect(dbInfo.tables.pageUpdates.count).toBe(2);
    expect(dbInfo.tables.recommendations.count).toBe(3);
    await reader.close();

    const validated = await validateAndPreviewImport(makeFile(blob, 'discover.zip', 'application/zip'));
    expect(validated.records).toHaveLength(1);
    expect(validated.discover?.favorites[0]).toMatchObject({ externalId: 'fav_1', title: '收藏文章', matchedTopicTitle: '向量数据库' });
    expect(validated.discover?.feeds[0]).toMatchObject({ url: 'https://feeds.example.com/feed.xml', title: '订阅源' });
    expect(validated.discover?.trackedPages[0]).toMatchObject({ url: 'https://example.com/watch', title: '关注页面' });
  });
});

describe('Discover backup validation', () => {
  it('drops unsafe or duplicate discover entries and clamps untrusted fields', async () => {
    const file = makeFile(
      payload({
        discover: {
          favorites: [
            { externalId: 'f1', url: 'https://example.com/1', title: 'A', savedAt: 123 },
            { externalId: 'f1', url: 'https://example.com/dup', title: '重复标识' },
            { externalId: 'f2', url: 'http://127.0.0.1/private', title: '内网' },
            { externalId: 'f3', url: 'https://example.com/3', title: 'B', sourceType: 'search', matchedTopicTitle: '主题', savedAt: 999 },
            { externalId: 'f4', url: 'https://example.com/4', title: '', savedAt: -5 },
            null,
            'bad',
          ],
          feeds: [
            {
              url: 'https://feeds.example.com/feed.xml',
              siteUrl: 'http://localhost/',
              title: 'Feed',
              intervalMinutes: 1,
              lastStatus: 'weird',
              enabled: false,
              createdAt: 100,
              updatedAt: 0,
            },
            { url: 'https://feeds.example.com/feed.xml', title: '重复地址' },
            { url: 'http://192.168.1.1/feed.xml', title: '内网订阅' },
          ],
          trackedPages: [
            {
              url: 'https://example.com/watch',
              title: 'Watch',
              intervalMinutes: 99999,
              lastStatus: 'ok',
              lastContentText: 'x'.repeat(40_000),
              lastContentHash: 'h',
              enabled: true,
              nextCheckAt: 0,
              createdAt: 200,
              updatedAt: 0,
            },
            { url: 'https://example.com/watch', title: '重复关注' },
            { url: 'https://example.com/other', title: 'Other', intervalMinutes: 30 },
          ],
        },
      }),
      'discover.json',
    );
    const validated = await validateAndPreviewImport(file);
    expect(validated.records).toHaveLength(0);
    const discover = validated.discover!;
    expect(discover.favorites.map((item) => item.externalId)).toEqual(['f1', 'f3', 'f4']);
    expect(discover.favorites[0]).toMatchObject({ url: 'https://example.com/1', title: 'A', savedAt: 123 });
    expect(discover.favorites[1]).toMatchObject({ sourceType: 'search', matchedTopicTitle: '主题', savedAt: 999 });
    expect(discover.favorites[2]).toMatchObject({ title: 'https://example.com/4', sourceTitle: 'example.com', sourceDomain: 'example.com' });
    expect(discover.favorites[2]!.savedAt).toBeGreaterThan(0);

    expect(discover.feeds).toHaveLength(1);
    expect(discover.feeds[0]).toMatchObject({
      url: 'https://feeds.example.com/feed.xml',
      siteUrl: 'https://feeds.example.com',
      title: 'Feed',
      domain: 'feeds.example.com',
      enabled: false,
      intervalMinutes: 5,
      lastStatus: 'never',
      createdAt: 100,
      updatedAt: 100,
    });

    expect(discover.trackedPages).toHaveLength(2);
    expect(discover.trackedPages[0]).toMatchObject({
      url: 'https://example.com/watch',
      title: 'Watch',
      intervalMinutes: 10_080,
      enabled: true,
      lastContentHash: 'h',
      createdAt: 200,
      updatedAt: 200,
    });
    expect(discover.trackedPages[0]!.lastContentText).toHaveLength(30_000);
    expect(discover.trackedPages[0]!.nextCheckAt).toBeGreaterThan(0);
    expect(discover.trackedPages[1]).toMatchObject({ url: 'https://example.com/other', intervalMinutes: 30, lastStatus: 'never' });
  });

  it('caps discover collections at their import safety limits', () => {
    const favorites = Array.from({ length: MAX_DISCOVER_FAVORITES + 1 }, (_, i) => ({
      externalId: `f${i}`,
      url: `https://example.com/f/${i}`,
      title: `Fav ${i}`,
    }));
    const feeds = Array.from({ length: MAX_DISCOVER_FEEDS + 1 }, (_, i) => ({
      url: `https://feeds.example.com/feed/${i}.xml`,
      title: `Feed ${i}`,
    }));
    const trackedPages = Array.from({ length: MAX_DISCOVER_TRACKED_PAGES + 1 }, (_, i) => ({
      url: `https://example.com/watch/${i}`,
      title: `Page ${i}`,
    }));
    const parsed = parseDiscoverBackup({ favorites, feeds, trackedPages });
    expect(parsed?.favorites).toHaveLength(MAX_DISCOVER_FAVORITES);
    expect(parsed?.feeds).toHaveLength(MAX_DISCOVER_FEEDS);
    expect(parsed?.trackedPages).toHaveLength(MAX_DISCOVER_TRACKED_PAGES);
  });
});

describe('Discover backup merge and replace recovery', () => {
  it('commits discover-only backups and merges without deleting existing items', async () => {
    const db = makeDb();
    const repo = new DiscoveryRepository(db);
    const now = Date.now();
    const existingFavId = await db.favorites.add({
      externalId: 'f_existing',
      url: 'https://example.com/existing',
      title: '已有收藏',
      summary: '',
      sourceTitle: '示例站',
      sourceDomain: 'example.com',
      publishedAt: 0,
      sourceType: 'rss',
      savedAt: 5000,
    });
    const existingFeed = await repo.upsertFeed({
      url: 'https://existing.example.com/feed.xml',
      siteUrl: 'https://existing.example.com',
      title: '已有订阅源',
      domain: 'existing.example.com',
      sourceType: 'custom',
      enabled: true,
      lastFetchedAt: now,
      lastStatus: 'ok',
      itemCount: 1,
    });
    const existingPage = await repo.putTrackedPage({
      url: 'https://existing.example.com/page',
      title: '已有页面',
      domain: 'existing.example.com',
      intervalMinutes: 60,
      enabled: true,
      lastCheckedAt: now,
      nextCheckAt: now + 60_000,
      lastContentHash: 'hash',
      lastContentText: '旧正文',
      lastStatus: 'ok',
      changeCount: 0,
    });

    const future = Date.now() + 100_000;
    const file = makeFile(
      payload({
        discover: {
          favorites: [
            { externalId: 'f_existing', url: 'https://example.com/existing', title: '更新后的已有收藏', savedAt: 1000 },
            { externalId: 'f_new', url: 'https://example.com/new', title: '新增收藏', savedAt: 2000 },
          ],
          feeds: [
            {
              url: 'https://existing.example.com/feed.xml',
              siteUrl: 'https://existing.example.com',
              title: '更新后的订阅源',
              createdAt: 111,
              updatedAt: future,
              lastStatus: 'ok',
            },
            {
              url: 'https://new.example.com/feed.xml',
              siteUrl: 'https://new.example.com',
              title: '新增订阅源',
              createdAt: 300,
              updatedAt: 300,
            },
          ],
          trackedPages: [
            { url: 'https://existing.example.com/page', title: '更新后的页面', createdAt: 222, updatedAt: 222 },
            { url: 'https://new.example.com/page', title: '新增页面', createdAt: 333, updatedAt: 333 },
          ],
        },
      }),
      'discover-only.json',
    );

    const history = createServicesForDatabase(db);
    const importSvc = new ImportService(history, new InsightService(db), repo);
    const validated = await importSvc.previewFile(file);
    expect(validated.records).toHaveLength(0);
    expect(validated.discover?.favorites).toHaveLength(2);
    const result = await importSvc.commit(validated, 'merge');
    expect(result).toMatchObject({ imported: 0, merged: 0, skipped: 0, mode: 'merge' });

    const favorites = await db.favorites.toArray();
    expect(favorites).toHaveLength(2);
    const existingFav = favorites.find((item) => item.externalId === 'f_existing')!;
    expect(existingFav).toMatchObject({ id: existingFavId, title: '更新后的已有收藏', savedAt: 5000 });
    expect(favorites.some((item) => item.externalId === 'f_new' && item.savedAt === 2000)).toBe(true);

    const feeds = await db.feeds.toArray();
    expect(feeds).toHaveLength(2);
    const existingFeedAfter = feeds.find((item) => item.url === 'https://existing.example.com/feed.xml')!;
    expect(existingFeedAfter).toMatchObject({
      id: existingFeed.id,
      title: '更新后的订阅源',
      createdAt: existingFeed.createdAt,
      updatedAt: future,
    });
    expect(feeds.some((item) => item.url === 'https://new.example.com/feed.xml')).toBe(true);

    const pages = await db.trackedPages.toArray();
    expect(pages).toHaveLength(2);
    const existingPageAfter = pages.find((item) => item.url === 'https://existing.example.com/page')!;
    expect(existingPageAfter).toMatchObject({
      id: existingPage.id,
      title: '更新后的页面',
      createdAt: existingPage.createdAt,
    });
    expect(pages.some((item) => item.url === 'https://new.example.com/page')).toBe(true);
  });

  it('replace mode clears recommendation cache but preserves favorites and follows', async () => {
    const db = makeDb();
    const repo = new DiscoveryRepository(db);
    const now = Date.now();
    const history = createServicesForDatabase(db);
    await history.upsertBatch([{ url: 'https://old.example.com/', title: 'Old', lastVisitTime: now - 10_000, visitCount: 1 }]);
    await db.favorites.add({
      externalId: 'f_keep',
      url: 'https://example.com/keep',
      title: '保留的收藏',
      summary: '',
      sourceTitle: '示例站',
      sourceDomain: 'example.com',
      publishedAt: 0,
      sourceType: 'rss',
      savedAt: now,
    });
    await repo.upsertFeed({
      url: 'https://keep.example.com/feed.xml',
      siteUrl: 'https://keep.example.com',
      title: '保留的订阅',
      domain: 'keep.example.com',
      sourceType: 'custom',
      enabled: true,
      lastFetchedAt: now,
      lastStatus: 'ok',
      itemCount: 0,
    });
    await repo.putTrackedPage({
      url: 'https://keep.example.com/page',
      title: '保留的关注页面',
      domain: 'keep.example.com',
      intervalMinutes: 60,
      enabled: true,
      lastCheckedAt: now,
      nextCheckAt: now + 60_000,
      lastContentHash: 'hash',
      lastContentText: '正文',
      lastStatus: 'ok',
      changeCount: 0,
    });
    await db.recommendations.put({
      externalId: 'rec_old',
      url: 'https://example.com/rec',
      title: '旧推荐缓存',
      summary: '',
      sourceTitle: '示例站',
      sourceDomain: 'example.com',
      publishedAt: now,
      sourceType: 'rss',
      score: 80,
      reasons: ['和你的兴趣接近'],
      discoveredAt: now,
      fetchedAt: now,
    });

    const file = makeFile(
      JSON.stringify({
        app: 'WebMemory',
        formatVersion: 1,
        schemaVersion: 5,
        recordCount: 1,
        records: [{ url: 'https://new.example.com/', title: 'New', lastVisitTime: now, visitCount: 1 }],
        discover: {
          favorites: [{ externalId: 'f_incoming', url: 'https://example.com/incoming', title: '导入收藏', savedAt: now + 1 }],
          feeds: [],
          trackedPages: [],
        },
      }),
      'replace.json',
    );
    const importSvc = new ImportService(history, new InsightService(db), repo);
    const validated = await importSvc.previewFile(file);
    await importSvc.commit(validated, 'replace');

    expect((await history.getStats()).totalRecords).toBe(1);
    expect(await db.recommendations.count()).toBe(0);
    expect(await db.favorites.count()).toBe(2);
    expect((await db.favorites.toArray()).some((item) => item.externalId === 'f_keep')).toBe(true);
    expect((await db.favorites.toArray()).some((item) => item.externalId === 'f_incoming')).toBe(true);
    expect(await db.feeds.count()).toBe(1);
    expect(await db.trackedPages.count()).toBe(1);
  });
});
