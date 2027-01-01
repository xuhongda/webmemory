export interface HistoryRecord {
  id?: number;
  url: string;
  title: string;
  domain: string;
  firstVisitTime: number;
  lastVisitTime: number;
  visitCount: number;
  totalDwellMs?: number;
  activeDays?: number;
  lastDwellDay?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SettingRecord<T = unknown> {
  id?: number;
  key: string;
  value: T;
}

export interface AppSettings {
  recordingEnabled: boolean;
  attentionTrackingEnabled: boolean;
  excludedDomains: string[];
  initialImportCompleted: boolean;
  lastSyncTime: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  recordingEnabled: true,
  attentionTrackingEnabled: true,
  excludedDomains: [],
  initialImportCompleted: false,
  lastSyncTime: 0,
};

export interface HistoryInput {
  url: string;
  title?: string;
  domain?: string;
  firstVisitTime?: number;
  lastVisitTime?: number;
  visitCount?: number;
  totalDwellMs?: number;
  activeDays?: number;
  lastDwellDay?: string;
}

export interface HistoryStats {
  totalRecords: number;
  totalVisits: number;
  todayRecords: number;
  domainCount: number;
  databaseSizeBytes: number | null;
}

export type HistorySortBy = 'lastVisitTime' | 'visitCount' | 'firstVisitTime';

export interface HistoryQuery {
  offset?: number;
  limit?: number;
  domain?: string;
  startTime?: number;
  endTime?: number;
  sortBy?: HistorySortBy;
  sortDirection?: 'asc' | 'desc';
}

export interface PagedResult<T> {
  items: T[];
  total: number;
  hasMore: boolean;
}

export type ImportMode = 'merge' | 'replace';

export interface ExportMetadata {
  app: 'WebMemory';
  formatVersion: 1;
  exportedAt: string;
  exportedAtTimestamp: number;
  recordCount: number;
  schemaVersion: number;
}

export interface ExportPayload extends ExportMetadata {
  records: HistoryRecord[];
  insights?: InsightsBackup;
}

export interface BackupManifest {
  app: 'WebMemory';
  backupVersion: 1;
  createdAt: string;
  databaseName: string;
  databaseSchemaVersion: number;
  dexieVersion: string;
  fileName: string;
  recordCount: number;
  totalVisits: number;
  dataSha256?: string;
  files: {
    data: string;
    databaseInfo: string;
  };
}

export interface DatabaseBackupInfo {
  databaseName: string;
  schemaVersion: number;
  tables: Record<string, { count: number }>;
  exportedAt: string;
  checksumAlgorithm: string;
  dataChecksum?: string;
}

export interface ImportPreview {
  fileName: string;
  format: 'json' | 'zip';
  exportedAt?: string;
  recordCount: number;
  validRecordCount: number;
  duplicateCount: number;
  invalidRecordCount: number;
  dateRange: { min: number; max: number } | null;
  schemaVersion: number;
  totalVisits: number;
  overlapWithExisting?: number;
}

export interface ValidatedImport {
  preview: ImportPreview;
  records: HistoryInput[];
  insights?: InsightsBackup;
}

export interface ImportResult {
  imported: number;
  merged: number;
  skipped: number;
  mode: ImportMode;
}

export interface ExportProgress {
  phase: 'preparing' | 'querying' | 'packaging' | 'saving' | 'done' | 'error';
  percent: number;
  message: string;
}

export type MessageType =
  | 'WEBMEMORY_OPEN_MANAGER'
  | 'WEBMEMORY_DATA_CHANGED'
  | 'WEBMEMORY_IMPORT_HISTORY'
  | 'WEBMEMORY_HISTORY_STATUS'
  | 'WEBMEMORY_SETTINGS_CHANGED';

export interface ExtensionMessage {
  type: MessageType;
  route?: string;
  payload?: unknown;
}

export type TopicStatus = 'active' | 'paused' | 'archived';
export type InsightCardType = 'resume' | 'unresolved' | 'review' | 'noise';
export type FeedbackValue = 'up' | 'down';

export interface TopicRecord {
  id?: number;
  key: string;
  title: string;
  isCustomTitle?: boolean;
  keywords: string[];
  centroid: Record<string, number>;
  status: TopicStatus;
  goalNote: string;
  firstActiveAt: number;
  lastActiveAt: number;
  pageCount: number;
  uniqueUrlCount: number;
  totalDwellMs: number;
  unresolvedSearches: number;
  heatScore: number;
  topQueries?: Array<{ query: string; count: number }>;
  createdAt: number;
  updatedAt: number;
}

export interface TopicPageRecord {
  id?: number;
  topicId: number;
  url: string;
  canonicalUrl: string;
  title: string;
  domain: string;
  similarity: number;
  valueScore: number;
  valueReasons: string[];
  dwellMs: number;
  visitCount: number;
  lastVisitTime: number;
  searchQueries: string[];
  isKeyPage: boolean;
  isSearchPage: boolean;
  updatedAt: number;
}

export interface DigestRecord {
  id?: number;
  type: 'daily' | 'weekly';
  periodKey: string;
  summary: string;
  insightJson: string;
  createdAt: number;
}

export interface TopicBundle {
  topic: TopicRecord;
  pages: TopicPageRecord[];
}

export interface InsightTopicBackupMeta {
  key: string;
  keywords: string[];
  title?: string;
  isCustomTitle?: boolean;
  goalNote: string;
  status: TopicStatus;
}

export interface InsightsBackup {
  topicMeta: InsightTopicBackupMeta[];
  urlFeedback: Record<string, FeedbackValue>;
  dismissedTopicKeys: string[];
}

export interface InsightEvidenceUrl {
  url: string;
  title: string;
  domain: string;
}

export interface InsightCard {
  id: string;
  type: InsightCardType;
  title: string;
  description: string;
  reason: string;
  score: number;
  topicKey?: string;
  topicId?: number;
  urls: InsightEvidenceUrl[];
  actionLabel: string;
  createdAt: number;
}

export interface DigestMetrics {
  periodKey: string;
  rangeDays: number;
  rawRecordCount: number;
  canonicalPageCount: number;
  nonSearchCanonicalCount?: number;
  topicCount: number;
  reductionRatio: number;
  totalDwellMs: number;
  todayDwellMs: number;
  unresolvedTopicCount: number;
  topKeywords: string[];
  topSearchQueries: string[];
  topDomains: string[];
}

export interface DashboardInsightData {
  digest: DigestRecord;
  metrics: DigestMetrics;
  cards: InsightCard[];
  topics: TopicBundle[];
  lastComputedAt: number;
  stale: boolean;
}
