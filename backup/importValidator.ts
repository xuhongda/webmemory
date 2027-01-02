import { ZipReader, BlobReader, TextWriter } from '@zip.js/zip.js';
import type {
  BackupManifest,
  DiscoverBackup,
  ExportPayload,
  FavoriteRecord,
  FeedRecord,
  FeedbackValue,
  HistoryInput,
  ImportPreview,
  InsightsBackup,
  TrackedPageRecord,
  ValidatedImport,
} from '../types';
import { DATABASE_SCHEMA_VERSION } from '../database/db';
import { mergeDwellFields, normalizeHistoryInput } from '../database/historyRepository';
import { normalizeDailyDwellMs } from '../utils/dwell';
import { sha256Hex } from './checksum';
import { isSafePublicHttpUrl } from '../utils/urlSafety';
import { getDomainFromUrl } from '../utils/url';

export const MAX_IMPORT_FILE_BYTES = 512 * 1024 * 1024;
export const MAX_IMPORT_RECORDS = 2_000_000;
export const MAX_DISCOVER_FAVORITES = 5_000;
export const MAX_DISCOVER_FEEDS = 1_000;
export const MAX_DISCOVER_TRACKED_PAGES = 2_000;
const SUPPORTED_FORMAT_VERSION = 1;
const SAFE_JSON_ENTRY_NAME = /^[A-Za-z0-9_.-]+\.json$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function boundedText(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

function finiteNonNegative(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function finitePositive(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function clampDiscoverInterval(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(5, Math.min(10_080, Math.round(value)));
}

function parseAdaptiveState(item: Record<string, unknown>, intervalMinutes: number) {
  const parseCount = (value: unknown) => Math.min(
    9999,
    Math.floor(finiteNonNegative(value, 0)),
  );
  const recentWindowStartAt = finitePositive(item.recentWindowStartAt, 0);
  return {
    scheduleMode: item.scheduleMode === 'manual' ? 'manual' as const : 'auto' as const,
    effectiveIntervalMinutes: clampDiscoverInterval(item.effectiveIntervalMinutes, intervalMinutes),
    failureCount: parseCount(item.failureCount),
    unchangedCheckCount: parseCount(item.unchangedCheckCount),
    recentChangeCount: parseCount(item.recentChangeCount),
    ...(recentWindowStartAt > 0 ? { recentWindowStartAt } : {}),
  };
}

function parseFeedScheduleState(item: Record<string, unknown>, intervalMinutes: number) {
  const lastNewItemAt = finitePositive(item.lastNewItemAt, 0);
  return {
    ...parseAdaptiveState(item, intervalMinutes),
    ...(lastNewItemAt > 0 ? { lastNewItemAt } : {}),
  };
}

function parseDiscoverFavorites(raw: unknown): FavoriteRecord[] {
  if (!Array.isArray(raw)) return [];
  const result: FavoriteRecord[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, MAX_DISCOVER_FAVORITES)) {
    if (!isPlainObject(item)) continue;
    const url = boundedText(item.url, 2000);
    if (!url || !isSafePublicHttpUrl(url)) continue;
    const externalId = boundedText(item.externalId, 128);
    if (!externalId || seen.has(externalId)) continue;
    seen.add(externalId);
    const domain = getDomainFromUrl(url) || boundedText(item.sourceDomain, 200);
    const matchedTopicTitle = boundedText(item.matchedTopicTitle, 120);
    const hotPlatform =
      item.sourceType === 'hot' &&
      (item.hotPlatform === 'zhihu' || item.hotPlatform === 'weibo' || item.hotPlatform === 'douyin')
        ? item.hotPlatform
        : undefined;
    const hotRank =
      typeof item.hotRank === 'number' &&
      Number.isInteger(item.hotRank) &&
      item.hotRank > 0 &&
      item.hotRank <= 999
        ? item.hotRank
        : undefined;
    result.push({
      externalId,
      url,
      title: boundedText(item.title, 300) || url,
      summary: boundedText(item.summary, 1000),
      sourceTitle: boundedText(item.sourceTitle, 200) || domain,
      sourceDomain: boundedText(item.sourceDomain, 200) || domain,
      publishedAt: finiteNonNegative(item.publishedAt),
      sourceType:
        item.sourceType === 'search' || item.sourceType === 'hot' || item.sourceType === 'local'
          ? item.sourceType
          : 'rss',
      ...(matchedTopicTitle ? { matchedTopicTitle } : {}),
      ...(hotPlatform ? { hotPlatform } : {}),
      ...(hotRank ? { hotRank } : {}),
      savedAt: finitePositive(item.savedAt, Date.now()),
    });
  }
  return result;
}

function parseDiscoverFeeds(raw: unknown): FeedRecord[] {
  if (!Array.isArray(raw)) return [];
  const result: FeedRecord[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, MAX_DISCOVER_FEEDS)) {
    if (!isPlainObject(item)) continue;
    const url = boundedText(item.url, 2000);
    if (!url || !isSafePublicHttpUrl(url) || seen.has(url)) continue;
    seen.add(url);
    const domain = getDomainFromUrl(url) || boundedText(item.domain, 200);
    const rawSiteUrl = boundedText(item.siteUrl, 2000);
    const siteUrl = rawSiteUrl && isSafePublicHttpUrl(rawSiteUrl) ? rawSiteUrl : new URL(url).origin;
    const topicKey = boundedText(item.topicKey, 120);
    const lastError = boundedText(item.lastError, 300);
    const lastStatus = item.lastStatus === 'ok' || item.lastStatus === 'error' ? item.lastStatus : 'never';
    const createdAt = finitePositive(item.createdAt, Date.now());
    const intervalMinutes = clampDiscoverInterval(item.intervalMinutes, 60);
    result.push({
      url,
      siteUrl,
      title: boundedText(item.title, 200) || domain,
      domain,
      sourceType: item.sourceType === 'auto' ? 'auto' : 'custom',
      enabled: item.enabled !== false,
      ...(topicKey ? { topicKey } : {}),
      lastFetchedAt: finiteNonNegative(item.lastFetchedAt),
      lastStatus,
      ...(lastError ? { lastError } : {}),
      itemCount: Math.round(finiteNonNegative(item.itemCount)),
      intervalMinutes,
      ...parseFeedScheduleState(item, intervalMinutes),
      createdAt,
      updatedAt: finitePositive(item.updatedAt, createdAt),
    });
  }
  return result;
}

function parseDiscoverTrackedPages(raw: unknown): TrackedPageRecord[] {
  if (!Array.isArray(raw)) return [];
  const result: TrackedPageRecord[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, MAX_DISCOVER_TRACKED_PAGES)) {
    if (!isPlainObject(item)) continue;
    const url = boundedText(item.url, 2000);
    if (!url || !isSafePublicHttpUrl(url) || seen.has(url)) continue;
    seen.add(url);
    const domain = getDomainFromUrl(url) || boundedText(item.domain, 200);
    const intervalMinutes = clampDiscoverInterval(item.intervalMinutes, 60);
    const schedule = parseAdaptiveState(item, intervalMinutes);
    const createdAt = finitePositive(item.createdAt, Date.now());
    const lastCheckedAt = finiteNonNegative(item.lastCheckedAt);
    const lastError = boundedText(item.lastError, 300);
    const lastStatus = item.lastStatus === 'ok' || item.lastStatus === 'error' ? item.lastStatus : 'never';
    const lastChangeAt = finitePositive(item.lastChangeAt, 0);
    const httpEtag = boundedText(item.httpEtag, 256);
    const httpLastModified = boundedText(item.httpLastModified, 128);
    result.push({
      url,
      title: boundedText(item.title, 200) || url,
      domain,
      intervalMinutes,
      ...schedule,
      enabled: item.enabled !== false,
      lastCheckedAt,
      nextCheckAt: finitePositive(
        item.nextCheckAt,
        Date.now() + schedule.effectiveIntervalMinutes * 60_000,
      ),
      lastContentHash: boundedText(item.lastContentHash, 256),
      lastContentText: boundedText(item.lastContentText, 30_000),
      lastStatus,
      ...(lastError ? { lastError } : {}),
      ...(httpEtag ? { httpEtag } : {}),
      ...(httpLastModified ? { httpLastModified } : {}),
      ...(lastChangeAt > 0 ? { lastChangeAt } : {}),
      changeCount: Math.round(finiteNonNegative(item.changeCount)),
      createdAt,
      updatedAt: finitePositive(item.updatedAt, createdAt),
    });
  }
  return result;
}

export function parseDiscoverBackup(raw: unknown): DiscoverBackup | undefined {
  if (!isPlainObject(raw)) return undefined;
  const favorites = parseDiscoverFavorites(raw.favorites);
  const feeds = parseDiscoverFeeds(raw.feeds);
  const trackedPages = parseDiscoverTrackedPages(raw.trackedPages);
  if (favorites.length === 0 && feeds.length === 0 && trackedPages.length === 0) return undefined;
  return { favorites, feeds, trackedPages };
}

function parseInsightsBackup(raw: unknown): InsightsBackup | undefined {
  if (!isPlainObject(raw)) return undefined;
  const topicMeta: InsightsBackup['topicMeta'] = [];
  if (Array.isArray(raw.topicMeta)) {
    for (const item of raw.topicMeta) {
      if (!isPlainObject(item) || typeof item.key !== 'string' || !item.key) continue;
      const status = item.status === 'paused' || item.status === 'archived' ? item.status : 'active';
      topicMeta.push({
        key: item.key.slice(0, 64),
        keywords: Array.isArray(item.keywords) ? item.keywords.filter((kw): kw is string => typeof kw === 'string').slice(0, 12) : [],
        title: typeof item.title === 'string' && item.title.trim() ? item.title.trim().slice(0, 60) : undefined,
        isCustomTitle: item.isCustomTitle === true,
        goalNote: typeof item.goalNote === 'string' ? item.goalNote.trim().slice(0, 500) : '',
        status,
      });
    }
  }
  const urlFeedback: Record<string, FeedbackValue> = {};
  if (isPlainObject(raw.urlFeedback)) {
    for (const [url, value] of Object.entries(raw.urlFeedback)) {
      if (url.length > 0 && (value === 'up' || value === 'down')) urlFeedback[url] = value;
    }
  }
  const dismissedTopicKeys = Array.isArray(raw.dismissedTopicKeys)
    ? Array.from(new Set(raw.dismissedTopicKeys.filter((key): key is string => typeof key === 'string' && key.length > 0))).slice(0, 500)
    : [];
  if (topicMeta.length === 0 && Object.keys(urlFeedback).length === 0 && dismissedTopicKeys.length === 0) return undefined;
  return { topicMeta, urlFeedback, dismissedTopicKeys };
}

function parseJsonText(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('文件不是有效的 JSON 格式，可能存在截断或语法错误。');
  }
}

function validateMetadata(payload: Record<string, unknown>): { exportedAt?: string; schemaVersion: number } {
  if (payload.app !== 'WebMemory') {
    throw new Error('文件格式不属于 WebMemory 备份（缺少 app = "WebMemory" 标识）。');
  }
  if (payload.formatVersion !== SUPPORTED_FORMAT_VERSION) {
    throw new Error(`不支持的数据格式版本：${String(payload.formatVersion)}。当前仅支持 formatVersion = 1。`);
  }
  const schemaVersion = payload.schemaVersion;
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion) || schemaVersion < 1) {
    throw new Error('备份缺少有效的数据库 Schema 版本号。');
  }
  if (schemaVersion > DATABASE_SCHEMA_VERSION) {
    throw new Error(`该备份由更高版本数据库生成（Schema v${schemaVersion}），当前扩展支持最高 v${DATABASE_SCHEMA_VERSION}，请先升级扩展。`);
  }
  if (!Array.isArray(payload.records)) {
    throw new Error('备份文件缺少 records 数组。');
  }
  if (typeof payload.recordCount !== 'number' || payload.recordCount !== payload.records.length) {
    throw new Error(`数据完整性检查失败：元数据记录数 (${String(payload.recordCount)}) 与实际数组长度 (${payload.records.length}) 不一致。`);
  }
  if (payload.recordCount > MAX_IMPORT_RECORDS) {
    throw new Error(`备份记录数量超过安全上限（${MAX_IMPORT_RECORDS.toLocaleString()} 条）。`);
  }
  if (payload.exportedAt !== undefined && typeof payload.exportedAt !== 'string') {
    throw new Error('备份 exportedAt 字段格式不正确。');
  }
  return { exportedAt: payload.exportedAt as string | undefined, schemaVersion };
}

async function readZipText(file: Blob): Promise<{ dataText: string; manifestText: string; manifest: BackupManifest }> {
  const reader = new ZipReader(new BlobReader(file));
  try {
    const entries = await reader.getEntries();
    const fileEntries = new Map(entries.filter((entry) => !entry.directory).map((entry) => [entry.filename, entry]));
    for (const entry of entries) {
      if (entry.uncompressedSize !== undefined && entry.uncompressedSize > MAX_IMPORT_FILE_BYTES) {
        throw new Error(`ZIP 内文件 ${entry.filename} 解压后超过安全大小限制。`);
      }
    }

    const manifestEntry = fileEntries.get('manifest.json');
    if (!manifestEntry) throw new Error('ZIP 备份包缺少备份清单 manifest.json。');
    const manifestText = await manifestEntry.getData(new TextWriter());
    const manifestRaw = parseJsonText(manifestText);
    if (!isPlainObject(manifestRaw)) throw new Error('ZIP 清单 manifest.json 格式不正确。');
    if (manifestRaw.app !== 'WebMemory' || manifestRaw.backupVersion !== 1) {
      throw new Error('ZIP 清单的备份标识或 backupVersion 不受支持。');
    }
    if (typeof manifestRaw.databaseSchemaVersion === 'number' && manifestRaw.databaseSchemaVersion > DATABASE_SCHEMA_VERSION) {
      throw new Error(`ZIP 清单对应的数据库 Schema 版本 (v${manifestRaw.databaseSchemaVersion}) 高于当前支持版本 (v${DATABASE_SCHEMA_VERSION})。`);
    }
    const filesInfo = isPlainObject(manifestRaw.files) ? manifestRaw.files : {};
    const dataFileName = typeof filesInfo.data === 'string' ? filesInfo.data : 'data.json';
    if (!SAFE_JSON_ENTRY_NAME.test(dataFileName)) {
      throw new Error('ZIP 清单中的数据文件名不合法。');
    }
    const dataEntry = fileEntries.get(dataFileName);
    if (!dataEntry) throw new Error(`ZIP 备份包缺少完整数据文件 ${dataFileName}。`);
    const dataText = await dataEntry.getData(new TextWriter());

    if (typeof manifestRaw.dataSha256 === 'string' && manifestRaw.dataSha256.length > 0) {
      const actualHash = await sha256Hex(dataText);
      if (actualHash.toLowerCase() !== manifestRaw.dataSha256.toLowerCase()) {
        throw new Error('ZIP 数据完整性校验失败（SHA-256 不匹配），文件可能已损坏或被修改。');
      }
    }
    return { dataText, manifestText, manifest: manifestRaw as unknown as BackupManifest };
  } finally {
    await reader.close().catch(() => undefined);
  }
}

async function isZipBlob(file: Blob, fileName: string): Promise<boolean> {
  const header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const hasZipSignature = header[0] === 0x50 && header[1] === 0x4b && (header[2] === 3 || header[2] === 5 || header[2] === 7);
  return hasZipSignature || fileName.toLowerCase().endsWith('.zip');
}

export async function validateAndPreviewImport(file: Blob, fileName = 'backup.json'): Promise<ValidatedImport> {
  if (file.size === 0) throw new Error('所选文件为空。');
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    throw new Error('备份文件超过 512 MB 安全上限，请拆分或确认文件来源。');
  }

  const zip = await isZipBlob(file, fileName);
  let rawPayload: unknown;
  let format: 'json' | 'zip' = 'json';
  let manifest: BackupManifest | undefined;

  if (zip) {
    format = 'zip';
    try {
      const result = await readZipText(file);
      manifest = result.manifest;
      rawPayload = parseJsonText(result.dataText);
    } catch (error) {
      throw error instanceof Error ? error : new Error(`无法读取 ZIP 备份：${String(error)}`);
    }
  } else {
    rawPayload = parseJsonText(await file.text());
  }

  if (!isPlainObject(rawPayload)) throw new Error('备份 JSON 根节点必须是对象。');
  const { exportedAt, schemaVersion } = validateMetadata(rawPayload);
  const payload = rawPayload as unknown as ExportPayload;
  const rawRecords = payload.records as unknown[];

  const normalizedRecords: HistoryInput[] = [];
  let invalidRecordCount = 0;
  for (const raw of rawRecords) {
    if (!isPlainObject(raw)) {
      invalidRecordCount += 1;
      continue;
    }
    const lastVisit = raw.lastVisitTime;
    if (typeof lastVisit !== 'number' || !Number.isFinite(lastVisit) || lastVisit <= 0) {
      invalidRecordCount += 1;
      continue;
    }
    const input: HistoryInput = {
      url: typeof raw.url === 'string' ? raw.url : '',
      title: typeof raw.title === 'string' ? raw.title : undefined,
      domain: typeof raw.domain === 'string' ? raw.domain : undefined,
      lastVisitTime: lastVisit,
      firstVisitTime: typeof raw.firstVisitTime === 'number' ? raw.firstVisitTime : lastVisit,
      visitCount: typeof raw.visitCount === 'number' ? raw.visitCount : 1,
      totalDwellMs:
        typeof raw.totalDwellMs === 'number' && Number.isFinite(raw.totalDwellMs) && raw.totalDwellMs > 0 ? raw.totalDwellMs : undefined,
      dailyDwellMs: normalizeDailyDwellMs(raw.dailyDwellMs),
      activeDays:
        typeof raw.activeDays === 'number' && Number.isFinite(raw.activeDays) && raw.activeDays >= 1 ? raw.activeDays : undefined,
      lastDwellDay:
        typeof raw.lastDwellDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.lastDwellDay) ? raw.lastDwellDay : undefined,
    };
    const normalized = normalizeHistoryInput(input);
    if (!normalized) invalidRecordCount += 1;
    else normalizedRecords.push(normalized);
  }

  if (rawRecords.length > 0 && normalizedRecords.length === 0) {
    throw new Error('备份中的所有记录均未通过完整性与 URL 有效性校验，已取消导入。');
  }

  const uniqueMap = new Map<string, HistoryInput>();
  for (const record of normalizedRecords) {
    const existing = uniqueMap.get(record.url);
    if (!existing) uniqueMap.set(record.url, record);
    else {
      uniqueMap.set(record.url, {
        ...record,
        ...mergeDwellFields(existing, record),
        title: record.title && record.title !== record.url ? record.title : existing.title,
        firstVisitTime: Math.min(existing.firstVisitTime!, record.firstVisitTime!),
        lastVisitTime: Math.max(existing.lastVisitTime!, record.lastVisitTime!),
        visitCount: Math.max(existing.visitCount!, record.visitCount!),
      });
    }
  }

  const uniqueRecords = Array.from(uniqueMap.values());
  let minTime = Infinity;
  let maxTime = -Infinity;
  for (const record of uniqueRecords) {
    const time = record.lastVisitTime!;
    if (time < minTime) minTime = time;
    if (time > maxTime) maxTime = time;
  }
  const preview: ImportPreview = {
    fileName,
    format,
    exportedAt: exportedAt ?? (manifest?.createdAt || undefined),
    recordCount: rawRecords.length,
    validRecordCount: uniqueRecords.length,
    duplicateCount: normalizedRecords.length - uniqueRecords.length,
    invalidRecordCount,
    dateRange: uniqueRecords.length > 0 ? { min: minTime, max: maxTime } : null,
    schemaVersion,
    totalVisits: uniqueRecords.reduce((sum, record) => sum + (record.visitCount ?? 1), 0),
  };

  const discover = parseDiscoverBackup(payload.discover);
  return {
    preview,
    records: uniqueRecords,
    insights: parseInsightsBackup(payload.insights),
    ...(discover ? { discover } : {}),
  };
}
