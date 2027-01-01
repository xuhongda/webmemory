import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { createServicesForDatabase } from '../services/historyService';
import { InsightService } from '../services/insightService';
import { SettingsRepository } from '../database/settingsRepository';
import { createAttentionTracker } from '../collectors/attentionTracker';
import { DEFAULT_SETTINGS } from '../types';

let seq = 0;
const dbs: WebMemoryDatabase[] = [];
function makeDb() {
  const db = new WebMemoryDatabase(`InsightTest_${Date.now()}_${seq++}`);
  dbs.push(db);
  return db;
}

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

function seedRecords() {
  const now = Date.now();
  return [
    { url: 'https://milvus.io/docs/a?utm_source=x', title: 'Milvus 向量索引类型与性能调优指南', lastVisitTime: now - 2 * 3_600_000, visitCount: 4 },
    { url: 'https://qdrant.tech/docs/b', title: 'Qdrant 向量数据库索引配置与检索优化', lastVisitTime: now - 1.8 * 3_600_000, visitCount: 2 },
    { url: 'https://zilliz.com/blog/c', title: 'Milvus 向量数据库选型与检索性能对比', lastVisitTime: now - 1.6 * 3_600_000, visitCount: 3 },
  ];
}

describe('InsightService and derived repositories', () => {
  it('rebuilds derived topics atomically, preserves user metadata across rebuilds and never mutates raw history on group delete', async () => {
    const db = makeDb();
    const history = createServicesForDatabase(db);
    await history.upsertBatch(seedRecords());
    const service = new InsightService(db);

    const first = await service.getDashboardData(true);
    expect(first.topics.length).toBeGreaterThan(0);
    expect(first.cards.length).toBeGreaterThan(0);
    expect(first.digest.summary).toContain('线索复盘');

    const topic = first.topics[0]!.topic;
    await service.updateTopicMeta(topic.id!, { title: '我的向量库调研', goalNote: '重点比较索引内存占用', status: 'paused' });

    const rebuilt = await service.getDashboardData(true);
    const matched = rebuilt.topics.find((b) => b.topic.goalNote === '重点比较索引内存占用');
    expect(matched?.topic.title).toBe('我的向量库调研');
    expect(matched?.topic.status).toBe('paused');

    // Cached read returns consistent bundles.
    const cached = await service.getDashboardData(false);
    expect(cached.topics.length).toBe(rebuilt.topics.length);

    const beforeRaw = await history.getStats();
    await service.deleteTopicGrouping(matched!.topic.id!);
    expect(await service.getTopicBundle(matched!.topic.id!)).toBeNull();
    expect((await history.getStats()).totalRecords).toBe(beforeRaw.totalRecords);

    await history.clearAll();
    expect(await db.topics.count()).toBe(0);
    expect(await db.topicPages.count()).toBe(0);
  });

  it('persists URL feedback and filters downvoted URLs from cached recommendations', async () => {
    const db = makeDb();
    const history = createServicesForDatabase(db);
    await history.upsertBatch(seedRecords());
    const service = new InsightService(db);
    const data = await service.getDashboardData(true);
    const targetUrl = data.cards.flatMap((c) => c.urls)[0]?.url;
    if (targetUrl) {
      await service.setUrlFeedback(targetUrl, 'down');
      const cached = await service.getDashboardData(false);
      expect(cached.cards.every((c) => c.urls.every((u) => u.url !== targetUrl))).toBe(true);
      expect(await service.getUrlFeedback(targetUrl)).toBe('down');
    }
  });

  it('recomputes cached digest as soon as newer history arrives', async () => {
    const db = makeDb();
    const history = createServicesForDatabase(db);
    const service = new InsightService(db);
    const empty = await service.getDashboardData(false);
    expect(empty.metrics.rawRecordCount).toBe(0);

    const future = Date.now() + 5_000;
    await history.upsertBatch(seedRecords().map((record) => ({ ...record, lastVisitTime: future })));
    const refreshed = await service.getDashboardData(false);
    expect(refreshed.metrics.rawRecordCount).toBe(3);
    expect(refreshed.topics.length).toBeGreaterThan(0);
  });

  it('invalidates cached digest after deleting pages so next read rebuilds', async () => {
    const db = makeDb();
    const history = createServicesForDatabase(db);
    await history.upsertBatch(seedRecords());
    const service = new InsightService(db);
    await service.getDashboardData(true);
    expect(await db.digests.count()).toBe(1);

    const firstRecord = (await history.getAll())[0]!;
    await history.deleteByIds([firstRecord.id!]);
    expect(await db.digests.count()).toBe(0);

    const refreshed = await service.getDashboardData(false);
    expect(refreshed.metrics.rawRecordCount).toBe(2);
    expect(await db.digests.count()).toBe(1);
  });

  it('round-trips topic metadata, feedback and dismissed keys through backup and rebuild', async () => {
    const sourceDb = makeDb();
    const sourceHistory = createServicesForDatabase(sourceDb);
    await sourceHistory.upsertBatch(seedRecords());
    const source = new InsightService(sourceDb);
    const sourceData = await source.getDashboardData(true);
    const topic = sourceData.topics[0]!.topic;
    await source.updateTopicMeta(topic.id!, { title: '我的向量库调研', goalNote: '比较索引内存占用', status: 'paused' });
    const feedbackUrl = sourceData.cards.flatMap((card) => card.urls)[0]?.url ?? 'https://milvus.io/docs/a';
    await source.setUrlFeedback(feedbackUrl, 'up');
    await source.dismissTopic('dismissed-topic-key');

    const backup = await source.exportBackup();
    expect(backup.topicMeta).toEqual([
      expect.objectContaining({
        key: topic.key,
        title: '我的向量库调研',
        isCustomTitle: true,
        goalNote: '比较索引内存占用',
        status: 'paused',
      }),
    ]);
    expect(backup.urlFeedback[feedbackUrl]).toBe('up');
    expect(backup.dismissedTopicKeys).toContain('dismissed-topic-key');

    const targetDb = makeDb();
    const targetHistory = createServicesForDatabase(targetDb);
    await targetHistory.upsertBatch(seedRecords());
    const target = new InsightService(targetDb);
    await target.applyBackup(backup, 'replace');

    const restored = await target.getDashboardData(true);
    const restoredTopic = restored.topics.find((bundle) => bundle.topic.goalNote === '比较索引内存占用');
    expect(restoredTopic?.topic.title).toBe('我的向量库调研');
    expect(restoredTopic?.topic.isCustomTitle).toBe(true);
    expect(restoredTopic?.topic.status).toBe('paused');
    expect(await target.getUrlFeedback(feedbackUrl)).toBe('up');
    expect(await target.getDismissedCount()).toBe(1);
    expect(await new SettingsRepository(targetDb).getValue('insightTopicMetaBackup', null)).toEqual({});
  });

  it('keeps local topic customizations over imported metadata during merge import', async () => {
    const sourceDb = makeDb();
    const sourceHistory = createServicesForDatabase(sourceDb);
    await sourceHistory.upsertBatch(seedRecords());
    const source = new InsightService(sourceDb);
    const sourceData = await source.getDashboardData(true);
    const sourceTopic = sourceData.topics[0]!.topic;
    await source.updateTopicMeta(sourceTopic.id!, { title: '导入标题', goalNote: '导入目标', status: 'archived' });
    const backup = await source.exportBackup();

    const targetDb = makeDb();
    const targetHistory = createServicesForDatabase(targetDb);
    await targetHistory.upsertBatch(seedRecords());
    const target = new InsightService(targetDb);
    const targetData = await target.getDashboardData(true);
    const targetTopic = targetData.topics.find((bundle) => bundle.topic.key === sourceTopic.key)?.topic ?? targetData.topics[0]!.topic;
    await target.updateTopicMeta(targetTopic.id!, { title: '本地标题', goalNote: '本地目标', status: 'paused' });

    await target.applyBackup(backup, 'merge');
    const rebuilt = await target.getDashboardData(true);
    const kept = rebuilt.topics.find((bundle) => bundle.topic.goalNote === '本地目标');
    expect(kept?.topic.title).toBe('本地标题');
    expect(kept?.topic.status).toBe('paused');
  });

  it('ignores legacy recording switches stored in older databases', async () => {
    const db = makeDb();
    const repo = new SettingsRepository(db);
    await repo.setValue('recordingEnabled', false);
    await repo.setValue('attentionTrackingEnabled', false);
    const settings = await repo.getAppSettings();
    expect(settings).toEqual({ excludedDomains: [], initialImportCompleted: false, lastSyncTime: 0 });
    expect(DEFAULT_SETTINGS).toEqual({ excludedDomains: [], initialImportCompleted: false, lastSyncTime: 0 });
  });
});

describe('AttentionTracker', () => {
  it('credits foreground dwell on tab switch and stops on idle or excluded domain', async () => {
    vi.useFakeTimers();
    let currentTime = 1_700_000_000_000;
    vi.setSystemTime(currentTime);

    let activeTabUrl: string = 'https://example.com/a';
    let idleState = 'active';
    const settings = { ...DEFAULT_SETTINGS };

    const storageData: Record<string, unknown> = {};
    const storageArea = {
      get: async (key: string) => ({ [key]: storageData[key] }),
      set: async (items: Record<string, unknown>) => Object.assign(storageData, items),
      remove: async (key: string) => {
        delete storageData[key];
      },
    } as unknown as chrome.storage.StorageArea;

    vi.stubGlobal('chrome', {
      tabs: { query: async () => [{ url: activeTabUrl }] },
      windows: { getLastFocused: async () => ({ id: 1, focused: true }) },
      idle: { queryState: async () => idleState },
    });

    const added: Array<{ url: string; delta: number }> = [];
    const tracker = createAttentionTracker({
      getSettings: async () => settings,
      addDwellTime: async (url, deltaMs) => {
        added.push({ url, delta: deltaMs });
        return true;
      },
      storageArea,
    });

    await tracker.checkpoint();
    currentTime += 45_000;
    vi.setSystemTime(currentTime);
    activeTabUrl = 'https://example.com/b';
    await tracker.checkpoint();
    expect(added.some((item) => item.url === 'https://example.com/a' && item.delta >= 44_000 && item.delta <= 46_000)).toBe(true);

    // Idle listener fires immediately when system transitions to idle, closing segment b without crediting idle time.
    idleState = 'idle';
    await tracker.checkpoint();
    currentTime += 40_000;
    vi.setSystemTime(currentTime);
    await tracker.checkpoint();
    expect(added.some((item) => item.url === 'https://example.com/b')).toBe(false);

    idleState = 'active';
    currentTime += 10_000;
    vi.setSystemTime(currentTime);
    await tracker.checkpoint();
    currentTime += 15_000;
    vi.setSystemTime(currentTime);
    settings.excludedDomains = ['example.com'];
    await tracker.checkpoint();
    currentTime += 30_000;
    vi.setSystemTime(currentTime);
    await tracker.checkpoint();
    expect(added.filter((item) => item.url === 'https://example.com/b')).toHaveLength(1);
  });
});
