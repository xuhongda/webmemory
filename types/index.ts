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
export type TrackedPageSourceType = 'auto' | 'custom';
export type FollowScheduleMode = 'auto' | 'manual';
export type AutoSourceDecisionStatus = 'added' | 'failed' | 'dismissed';

export interface AutoSourceDomainDecision {
  domain: string;
  status: AutoSourceDecisionStatus;
  at: number;
  url?: string;
  kind?: FollowItemKind;
  nextAttemptAt?: number;
  manual?: boolean;
}

export interface AutoFollowResult {
  scannedDomains: number;
  candidateDomains: number;
  added: number;
  feeds: number;
  pages: number;
  skipped: number;
}

/**
 * 推荐条目的来源类型：rss 订阅源 / search 公开搜索 / hot 平台热榜中段 / local 本地采集到的未读完内容。
 * hot 与 local 都不改变界面形态，只做候选池的输入与配额。
 */
export type RecommendationSourceType = 'rss' | 'search' | 'hot' | 'local';
/** 接入热榜／公开推荐入口的平台：知乎、微博给榜单话题，B站给作品，小红书给发现页首屏，抖音只有话题词。 */
export type HotPlatformId = 'zhihu' | 'weibo' | 'douyin' | 'bilibili' | 'xiaohongshu';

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
  sourceType: RecommendationSourceType;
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
  /** 仅 hot：来自哪个平台的榜单。 */
  hotPlatform?: HotPlatformId;
  /** 仅 hot：榜单原始名次，只用于内部去重与排序，不上界面。 */
  hotRank?: number;
  /** 题材家族，反馈闭环与打散依赖它。 */
  family?: string;
  /** 第一次真正出现在用户屏幕上（进视口）的时间；没露过面就没有这个字段。 */
  shownAt?: number;
  /** 曝光次数：续页、刷新重复露出会累加，用来算「同一屏打开率」。 */
  shownCount?: number;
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
  sourceType: RecommendationSourceType;
  matchedTopicTitle?: string;
  imageUrl?: string;
  /** 仅 hot：收藏时的平台榜单名次。 */
  hotPlatform?: HotPlatformId;
  hotRank?: number;
  savedAt: number;
}

export interface TrackedPageRecord extends AdaptiveScheduleState {
  id?: number;
  url: string;
  title: string;
  domain: string;
  /** auto 表示由高频浏览自动建立，custom 表示用户手动添加；老数据缺省按手动处理。 */
  sourceType?: TrackedPageSourceType;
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
  sourceType: RecommendationSourceType;
  matchedTopicTitle?: string;
  reasons: string[];
  relevance: number;
  discoveredAt: number;
  savedAt?: number;
  isFavorite: boolean;
  category: DiscoverCategoryId;
  /** 封面图地址；订阅源没给或加载失败时为空。 */
  imageUrl?: string;
  hotPlatform?: HotPlatformId;
  hotRank?: number;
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

/**
 * 本地采集到的「用户真实打开过」的平台内容。
 * 只存标题、一句摘要与封面地址，不存正文、不下载图片、不携带登录态。
 */
export interface PageExposureRecord {
  id?: number;
  url: string;
  canonicalUrl: string;
  platform: PlatformExplorationId | 'other';
  title: string;
  summary: string;
  imageUrl?: string;
  authorName?: string;
  visitCount: number;
  /** 累计停留时长（毫秒），来自历史记录已有口径。 */
  dwellMs: number;
  firstSeenAt: number;
  lastSeenAt: number;
  extraction: 'og' | 'title-only';
  status: 'ok' | 'login-wall' | 'empty';
}

/** 题材家族权重：deep 消费加权、shallow 降权（带 TTL），让排序跟着真实阅读走。 */
export interface FeedAffinityRecord {
  id?: number;
  family: string;
  weight: number;
  updatedAt: number;
  expiresAt?: number;
}
