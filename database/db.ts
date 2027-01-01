import Dexie, { type Table } from 'dexie';
import type { DigestRecord, HistoryRecord, SettingRecord, TopicPageRecord, TopicRecord } from '../types';

export const DATABASE_NAME = 'WebMemoryDB';
export const DATABASE_SCHEMA_VERSION = 3;
export const DEXIE_LIBRARY_VERSION =
  (Dexie as unknown as { semVer?: string }).semVer ?? String(Dexie.version);

export const HISTORY_STORE_SCHEMA = '++id, &url, domain, lastVisitTime, firstVisitTime, visitCount, [domain+lastVisitTime]';

export class WebMemoryDatabase extends Dexie {
  history!: Table<HistoryRecord, number>;
  settings!: Table<SettingRecord, number>;
  topics!: Table<TopicRecord, number>;
  topicPages!: Table<TopicPageRecord, number>;
  digests!: Table<DigestRecord, number>;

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
  }
}

export const database = new WebMemoryDatabase();
