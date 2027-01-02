import Dexie, { type Table } from 'dexie';
import type {
  DigestRecord,
  FavoriteRecord,
  FeedAffinityRecord,
  FeedRecord,
  HistoryRecord,
  PageExposureRecord,
  PageSnapshotRecord,
  PageUpdateRecord,
  RecommendationRecord,
  SettingRecord,
  TopicPageRecord,
  TopicRecord,
  TrackedPageRecord,
} from '../types';

export const DATABASE_NAME = 'WebMemoryDB';
export const DATABASE_SCHEMA_VERSION = 6;
export const DEXIE_LIBRARY_VERSION =
  (Dexie as unknown as { semVer?: string }).semVer ?? String(Dexie.version);

export const HISTORY_STORE_SCHEMA = '++id, &url, domain, lastVisitTime, firstVisitTime, visitCount, [domain+lastVisitTime]';

export class WebMemoryDatabase extends Dexie {
  history!: Table<HistoryRecord, number>;
  settings!: Table<SettingRecord, number>;
  topics!: Table<TopicRecord, number>;
  topicPages!: Table<TopicPageRecord, number>;
  digests!: Table<DigestRecord, number>;
  feeds!: Table<FeedRecord, number>;
  recommendations!: Table<RecommendationRecord, number>;
  trackedPages!: Table<TrackedPageRecord, number>;
  pageUpdates!: Table<PageUpdateRecord, number>;
  favorites!: Table<FavoriteRecord, number>;
  pageSnapshots!: Table<PageSnapshotRecord, number>;
  pageExposures!: Table<PageExposureRecord, number>;
  feedAffinities!: Table<FeedAffinityRecord, number>;

  constructor(name = DATABASE_NAME) {
    super(name);
    this.version(1).stores({
      history: '++id, &url, domain, lastVisitTime',
      settings: '++id, &key',
    });
    this.version(2)
      .stores({
        history: HISTORY_STORE_SCHEMA,
        settings: '++id, &key',
      })
      .upgrade(async (transaction) => {
        await transaction.table('settings').put({ key: 'schemaUpgradedAt', value: Date.now() });
      });
    this.version(3).stores({
      topics: '++id, &key, lastActiveAt, heatScore, status',
      topicPages: '++id, &canonicalUrl, topicId, [topicId+valueScore]',
      digests: '++id, &[type+periodKey], createdAt',
    });
    this.version(4).stores({
      feeds: '++id, &url, domain, enabled',
      recommendations: '++id, &externalId, publishedAt, score',
      trackedPages: '++id, &url, nextCheckAt, enabled',
      pageUpdates: '++id, trackedPageId, changedAt, read',
    });
    this.version(5).stores({
      favorites: '++id, &externalId, savedAt',
      pageSnapshots: '++id, trackedPageId, capturedAt',
    });
    // v6：新增「为你发现」的两类新输入——本地采集的平台曝光、题材家族亲和度。
    // 只新增表与一个索引，老数据零迁移；sourceType 由两值扩为四值属于类型层变更。
    this.version(6).stores({
      recommendations: '++id, &externalId, publishedAt, score, sourceType',
      pageExposures: '++id, &canonicalUrl, platform, lastSeenAt, [platform+lastSeenAt]',
      feedAffinities: '++id, &family, updatedAt',
    });
  }
}

export const database = new WebMemoryDatabase();
