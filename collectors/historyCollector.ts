import type { AppSettings, HistoryInput } from '../types';
import { getDomainFromUrl, isDomainExcluded, isSupportedWebUrl, normalizeTitle } from '../utils/url';
import { throwIfAborted } from '../utils/abort';
import type { UpsertOptions } from '../database/historyRepository';

export const MAX_HISTORY_IMPORT_RESULTS = 100_000;
export const DEFAULT_INITIAL_IMPORT_DAYS = 90;

export interface HistorySearchItem {
  url?: string;
  title?: string;
  lastVisitTime?: number;
  visitCount?: number;
}

export interface HistorySource {
  search(query: { text: string; startTime?: number; endTime?: number; maxResults?: number }): Promise<HistorySearchItem[]>;
  getVisits?(url: string): Promise<Array<{ visitTime?: number }>>;
}

export interface CollectorStore {
  upsertBatch(records: HistoryInput[], options?: UpsertOptions): Promise<{ added: number; updated: number }>;
  getSettings(): Promise<AppSettings>;
  updateSettings(patch: Partial<AppSettings>): Promise<AppSettings>;
}

export interface CollectSummary {
  fetched: number;
  valid: number;
  skippedExcluded: number;
  added: number;
  updated: number;
  syncedAt: number;
}

export interface ImportProgress {
  phase: 'search' | 'writing';
  percent: number;
  processed: number;
  total: number;
}

export interface ImportOptions {
  onProgress?: (progress: ImportProgress) => void;
  signal?: AbortSignal;
}

export function historyItemToInput(item: HistorySearchItem): HistoryInput | null {
  if (!isSupportedWebUrl(item.url)) return null;
  const now = Date.now();
  const lastVisitTime =
    typeof item.lastVisitTime === 'number' && Number.isFinite(item.lastVisitTime) && item.lastVisitTime > 0
      ? item.lastVisitTime
      : now;
  const visitCount =
    typeof item.visitCount === 'number' && Number.isFinite(item.visitCount)
      ? Math.max(1, Math.round(item.visitCount))
      : 1;
  return {
    url: item.url,
    title: normalizeTitle(item.title, item.url),
    domain: getDomainFromUrl(item.url),
    firstVisitTime: lastVisitTime,
    lastVisitTime,
    visitCount,
  };
}

export function filterExcludedInputs(inputs: HistoryInput[], excludedDomains: readonly string[]): {
  accepted: HistoryInput[];
  skipped: number;
} {
  const accepted = inputs.filter((input) => !isDomainExcluded(input.domain ?? getDomainFromUrl(input.url), excludedDomains));
  return { accepted, skipped: inputs.length - accepted.length };
}

export function mergeHistoryInputs(existing: HistoryInput, incoming: HistoryInput): HistoryInput {
  const now = Date.now();
  return {
    url: existing.url,
    title: incoming.title?.trim() && incoming.title !== incoming.url ? incoming.title : existing.title,
    domain: existing.domain || incoming.domain,
    firstVisitTime: Math.min(existing.firstVisitTime ?? existing.lastVisitTime ?? now, incoming.firstVisitTime ?? incoming.lastVisitTime ?? now),
    lastVisitTime: Math.max(existing.lastVisitTime ?? 0, incoming.lastVisitTime ?? 0),
    visitCount: Math.max(existing.visitCount ?? 1, incoming.visitCount ?? 1),
  };
}

export interface HistoryCollector {
  recordItems(items: HistorySearchItem[]): Promise<{ added: number; updated: number }>;
  importBrowserHistory(options?: { days?: number | null; maxResults?: number } & ImportOptions): Promise<CollectSummary>;
  syncIncremental(): Promise<CollectSummary>;
}

export function createHistoryCollector(source: HistorySource, store: CollectorStore): HistoryCollector {
  async function recordItems(items: HistorySearchItem[]) {
    if (items.length === 0) return { added: 0, updated: 0 };
    const settings = await store.getSettings();
    const inputs = items.map(historyItemToInput).filter((item): item is HistoryInput => item !== null);
    const { accepted } = filterExcludedInputs(inputs, settings.excludedDomains);
    if (accepted.length === 0) return { added: 0, updated: 0 };

    const enriched = source.getVisits
      ? await Promise.all(accepted.map(async (input) => {
          try {
            const visits = await source.getVisits!(input.url);
            if (visits.length === 0) return input;
            const latestVisit = visits.reduce(
              (max, visit) => (visit.visitTime && visit.visitTime > max ? visit.visitTime : max),
              0,
            );
            return {
              ...input,
              visitCount: Math.max(input.visitCount ?? 1, visits.length),
              lastVisitTime: latestVisit > 0 ? latestVisit : input.lastVisitTime!,
            };
          } catch {
            return input;
          }
        }))
      : accepted;
    return store.upsertBatch(enriched);
  }

  async function importRange(
    startTime: number,
    days: number | null,
    maxResults: number,
    options: ImportOptions = {},
  ): Promise<CollectSummary> {
    const { onProgress, signal } = options;
    throwIfAborted(signal);
    onProgress?.({ phase: 'search', percent: 2, processed: 0, total: 0 });
    const settings = await store.getSettings();
    const endTime = days === null || days === 0 ? undefined : Date.now();
    const items = await source.search({ text: '', startTime, endTime, maxResults });
    throwIfAborted(signal);
    onProgress?.({ phase: 'search', percent: 8, processed: items.length, total: items.length });
    const inputs = items.map(historyItemToInput).filter((item): item is HistoryInput => item !== null);
    const { accepted, skipped } = filterExcludedInputs(inputs, settings.excludedDomains);
    const result = accepted.length > 0
      ? await store.upsertBatch(accepted, {
          signal,
          onProgress: (progress) => {
            onProgress?.({
              phase: 'writing',
              percent: 10 + Math.round(progress.percent * 0.9),
              processed: progress.processed,
              total: progress.total,
            });
          },
        })
      : { added: 0, updated: 0 };
    const syncedAt = Date.now();
    await store.updateSettings({
      lastSyncTime: syncedAt,
      initialImportCompleted: true,
    });
    return {
      fetched: items.length,
      valid: accepted.length,
      skippedExcluded: skipped,
      ...result,
      syncedAt,
    };
  }

  return {
    recordItems,
    async importBrowserHistory(options) {
      const days = options?.days === undefined ? DEFAULT_INITIAL_IMPORT_DAYS : options.days;
      const maxResults = Math.min(Math.max(options?.maxResults ?? MAX_HISTORY_IMPORT_RESULTS, 1), 500_000);
      const startTime = days === null || days === 0 ? 0 : Date.now() - days * 86_400_000;
      return importRange(startTime, days, maxResults, { onProgress: options?.onProgress, signal: options?.signal });
    },
    async syncIncremental() {
      const settings = await store.getSettings();
      const overlap = 10 * 60 * 1000;
      const startTime = settings.lastSyncTime > 0 ? Math.max(0, settings.lastSyncTime - overlap) : Date.now() - DEFAULT_INITIAL_IMPORT_DAYS * 86_400_000;
      return importRange(startTime, null, MAX_HISTORY_IMPORT_RESULTS);    },
  };
}

export function createChromeHistorySource(): HistorySource {
  return {
    async search(query) {
      if (typeof chrome === 'undefined' || !chrome.history) {
        throw new Error('当前浏览器不支持 chrome.history，或扩展未获得浏览历史权限。');
      }
      return chrome.history.search(query);
    },
    async getVisits(url: string) {
      if (typeof chrome === 'undefined' || !chrome.history?.getVisits) return [];
      return chrome.history.getVisits({ url });
    },
  };
}
