import type { TodayDwellSource } from '../utils/dwell';

export interface HistoryRecord {
  id?: number;
  url: string;
  title: string;
  domain: string;
  firstVisitTime: number;
  lastVisitTime: number;
  visitCount: number;
  totalDwellMs?: number;
  dailyDwellMs?: Record<string, number>;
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
  excludedDomains: string[];
  initialImportCompleted: boolean;
  lastSyncTime: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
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
  dailyDwellMs?: Record<string, number>;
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
  discover?: DiscoverBackup;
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
  discover?: DiscoverBackup;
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
  todayDwellExactMs?: number;
  todayDwellLegacyMs?: number;
  todayDwellSource?: TodayDwellSource;
  unresolvedTopicCount: number;
  topKeywords: string[];
  topSearchQueries: string[];
  topDomains: string[];
}

export type InterestTrendDirection = 'new' | 'rising' | 'steady' | 'cooling';

export interface InterestShiftItem {
  topicKey: string;
  title: string;
  recentCount: number;
  previousCount: number;
  share: number;
  shareDelta: number;
  direction: InterestTrendDirection;
}

export interface ActivityBrief {
  todayPageCount: number;
  todayDwellMs: number;
  todayDwellExactMs: number;
  todayDwellLegacyMs: number;
  todayDwellSource: TodayDwellSource;
  activeTopicCount: number;
  interestShifts: InterestShiftItem[];
  headline: string;
}

export interface DashboardInsightData {
  digest: DigestRecord;
  metrics: DigestMetrics;
  cards: InsightCard[];
  topics: TopicBundle[];
  activity: ActivityBrief;
  lastComputedAt: number;
  stale: boolean;
}

export type FeedRecordSourceType = 'auto' | 'custom';
export type FollowScheduleMode = 'auto' | 'manual';

export interface AdaptiveScheduleState {
  scheduleMode?: FollowScheduleMode;
  effectiveIntervalMinutes?: number;
  failureCount?: number;
  unchangedCheckCount?: number;
  recentChangeCount?: number;
  recentWindowStartAt?: number;
}

export interface FeedRecord extends AdaptiveScheduleState {
  id?: number;
  url: string;
  siteUrl: string;
  title: string;
  domain: string;
  sourceType: FeedRecordSourceType;
  enabled: boolean;
  topicKey?: string;
  lastFetchedAt: number;
  lastStatus: 'ok' | 'error' | 'never';
  lastError?: string;
  itemCount: number;
  intervalMinutes?: number;
  lastNewItemAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface RecommendationRecord {
  id?: number;
  externalId: string;
  url: string;
  title: string;
  summary: string;
  sourceTitle: string;
  sourceDomain: string;
  publishedAt: number;
  sourceType: 'rss' | 'search';
  score: number;
  relevance?: number;
  reasons: string[];
  matchedTopicTitle?: string;
  topicKey?: string;
  discoveredAt?: number;
  fetchedAt: number;
  feedId?: number;
  feedback?: FeedbackValue;
  /** 条目自带的封面图地址；老数据没有这个字段，按无图渲染。 */
  imageUrl?: string;
}

export interface FavoriteRecord {
  id?: number;
  externalId: string;
  url: string;
  title: string;
  summary: string;
  sourceTitle: string;
  sourceDomain: string;
  publishedAt: number;
  sourceType: 'rss' | 'search';
  matchedTopicTitle?: string;
  imageUrl?: string;
  savedAt: number;
}

export interface TrackedPageRecord extends AdaptiveScheduleState {
  id?: number;
  url: string;
  title: string;
  domain: string;
  intervalMinutes: number;
  enabled: boolean;
  lastCheckedAt: number;
  nextCheckAt: number;
  lastContentHash: string;
  lastContentText: string;
  lastStatus: 'never' | 'ok' | 'error';
  lastError?: string;
  httpEtag?: string;
  httpLastModified?: string;
  lastChangeAt?: number;
  changeCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface QuickTrackResult {
  page: TrackedPageRecord;
  created: boolean;
  resumed: boolean;
  alreadyTracked: boolean;
}

export interface PageSnapshotRecord {
  id?: number;
  trackedPageId: number;
  url: string;
  title: string;
  contentHash: string;
  text: string;
  capturedAt: number;
}

export interface PageUpdateRecord {
  id?: number;
  trackedPageId: number;
  url: string;
  title: string;
  summary: string;
  changedAt: number;
  read: boolean;
  important?: boolean;
  beforeSnapshotId?: number;
  afterSnapshotId?: number;
}

export interface UpdateDiff {
  before?: PageSnapshotRecord;
  after?: PageSnapshotRecord;
  added: string[];
  removed: string[];
}

export interface TrackCheckOutcome {
  pageId: number;
  url: string;
  status: 'changed' | 'unchanged' | 'error';
  summary?: string;
  error?: string;
  important?: boolean;
  notified?: boolean;
}

export type DiscoverCategoryId = 'all' | 'ai' | 'software' | 'science' | 'industry' | 'other';
export type DiscoverViewMode = 'card' | 'list';
export type DiscoverSortMode = 'recommended' | 'latest' | 'relevance';
export type SearchEngineId = 'baidu' | 'bing' | 'duckduckgo';
export type PlatformExplorationId = 'xiaohongshu' | 'douyin' | 'bilibili' | 'zhihu' | 'weibo';

export interface DiscoverDisplayItem {
  externalId: string;
  url: string;
  title: string;
  summary: string;
  sourceTitle: string;
  sourceDomain: string;
  publishedAt: number;
  sourceType: 'rss' | 'search';
  matchedTopicTitle?: string;
  reasons: string[];
  relevance: number;
  discoveredAt: number;
  savedAt?: number;
  isFavorite: boolean;
  category: DiscoverCategoryId;
  /** 封面图地址；订阅源没给或加载失败时为空。 */
  imageUrl?: string;
  original: RecommendationRecord | null;
}

export interface PlatformExplorationKeyword {
  query: string;
  platformSearchUrl: string;
  publicSearchQuery: string;
}

export interface PlatformExploration {
  id: PlatformExplorationId;
  name: string;
  domain: string;
  siteUrl: string;
  visitCount: number;
  pageCount: number;
  lastVisitTime: number;
  keywords: PlatformExplorationKeyword[];
}

export interface DiscoverPreferences {
  discoveryEnabled: boolean;
  autoDiscoveryEnabled: boolean;
  updateNotificationsEnabled: boolean;
  viewMode: DiscoverViewMode;
  defaultSearchEngine: SearchEngineId;
  followingDefaultInterval: number;
  blockedTopicKeys: string[];
  customInterests: string[];
  hasPermission: boolean;
}

export interface DiscoveryStats {
  discoveredToday: number;
  featuredCount: number;
  freshCount: number;
  unreadUpdates: number;
  totalStored: number;
  latestDiscoveredAt: number;
}

export interface DiscoveryOverview {
  hasPermission: boolean;
  enabled: boolean;
  feeds: FeedRecord[];
  recommendations: RecommendationRecord[];
  favorites: FavoriteRecord[];
  suggestedQueries: string[];
  platformExplorations?: PlatformExploration[];
  lastAutoRefreshAt: number;
  stats: DiscoveryStats;
  latestUnreadUpdate: PageUpdateRecord | null;
  viewMode: DiscoverViewMode;
  defaultSearchEngine: SearchEngineId;
  followingDefaultInterval: number;
  blockedTopicKeys: string[];
  customInterests: string[];
  topInterests?: Array<{ key: string; title: string; confidence: number; evidence: string }>;
}

export interface TrackingOverview {
  hasPermission: boolean;
  pages: TrackedPageRecord[];
  updates: PageUpdateRecord[];
  unreadCount: number;
}

export type FollowItemKind = 'page' | 'feed';
export type FollowStatus = 'updated' | 'ok' | 'paused' | 'error' | 'pending';

export interface FollowingItem {
  kind: FollowItemKind;
  id: number;
  title: string;
  url: string;
  domain: string;
  enabled: boolean;
  status: FollowStatus;
  statusText: string;
  statusDetail: string;
  sourceLabel: string;
  lastCheckedAt: number;
  nextCheckAt?: number;
  intervalMinutes: number;
  effectiveIntervalMinutes?: number;
  scheduleMode: FollowScheduleMode;
  failureCount?: number;
  unreadUpdates: number;
  changeCount?: number;
  itemCount?: number;
  lastError?: string;
  createdAt: number;
}

export interface FollowingOverview {
  hasPermission: boolean;
  items: FollowingItem[];
  updates: PageUpdateRecord[];
  unreadCount: number;
}

export interface FollowingAddResult {
  kind: FollowItemKind;
  id: number;
  title: string;
  url: string;
  sourceLabel: string;
  firstStatus: 'ok' | 'error' | 'never';
  error?: string;
}

export interface DiscoverBackup {
  favorites: FavoriteRecord[];
  feeds: FeedRecord[];
  trackedPages: TrackedPageRecord[];
}
