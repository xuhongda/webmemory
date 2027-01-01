import MiniSearch, { type SearchResult } from 'minisearch';
import type { HistoryQuery, HistoryRecord, PagedResult } from '../types';
import { canonicalizeUrl, extractSearchQuery } from '../analysis/canonical';
import { historyService, type HistoryService } from '../services/historyService';
import { parseDateInputEnd, parseDateInputStart } from '../utils/date';

interface IndexedDocument {
  id: string;
  recordId: number | undefined;
  url: string;
  title: string;
  domain: string;
  firstVisitTime: number;
  lastVisitTime: number;
  visitCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface SearchFilters {
  query: string;
  domain?: string;
  startDate?: string;
  endDate?: string;
  sortBy?: 'relevance' | 'lastVisitTime' | 'visitCount';
}

export interface SearchPageOptions {
  offset?: number;
  limit?: number;
}

export interface SearchPageResult {
  items: SearchHistoryRecord[];
  total: number;
  elapsedMs: number;
}

/** 搜索结果里的一条记录：variants 表示被折叠掉的链接变体数量（含自身，最小 1）。 */
export interface SearchHistoryRecord extends HistoryRecord {
  variants: number;
}

export type SearchMode = 'keyword' | 'semantic';

/**
 * 语义检索预留接口：后续接入纯本地向量/嵌入模型时实现此接口即可，无需改动页面或索引逻辑。
 * candidates 已完成域名与日期过滤；实现方只需返回按相关度排序后的候选子集或完整列表。
 */
export interface SemanticSearchProvider {
  readonly id: string;
  search(query: string, candidates: HistoryRecord[]): Promise<HistoryRecord[]> | HistoryRecord[];
}

export function tokenizeForIndex(text: string): string[] {
  const tokens = new Set<string>();
  const segments = text.toLowerCase().match(/[\u4e00-\u9fff]+|[a-z0-9]+(?:[._:/-][a-z0-9]+)*/g) ?? [];
  for (const segment of segments) {
    if (/^[\u4e00-\u9fff]+$/.test(segment)) {
      if (segment.length <= 12) tokens.add(segment);
      for (let i = 0; i < segment.length; i++) {
        tokens.add(segment[i]!);
        if (i + 2 <= segment.length) tokens.add(segment.slice(i, i + 2));
      }
    } else {
      tokens.add(segment);
      for (const part of segment.split(/[^a-z0-9]+/)) {
        if (part.length >= 2 || /^\d$/.test(part)) tokens.add(part);
      }
    }
  }
  return Array.from(tokens);
}

export function tokenizeQuery(text: string): string[] {
  const tokens = new Set<string>();
  const segments = text.toLowerCase().match(/[\u4e00-\u9fff]+|[a-z0-9]+(?:[._:/-][a-z0-9]+)*|[^\s]+/g) ?? [];
  for (const segment of segments) {
    if (/^[\u4e00-\u9fff]+$/.test(segment)) {
      tokens.add(segment);
      for (let i = 0; i + 2 <= segment.length; i++) tokens.add(segment.slice(i, i + 2));
    } else {
      tokens.add(segment);
      for (const part of segment.split(/[^a-z0-9]+/)) {
        if (part) tokens.add(part);
      }
    }
  }
  return Array.from(tokens).filter(Boolean);
}

export function createMiniSearchInstance(): MiniSearch<IndexedDocument> {
  return new MiniSearch<IndexedDocument>({
    idField: 'id',
    fields: ['title', 'domain', 'url'],
    storeFields: ['recordId', 'url', 'title', 'domain', 'firstVisitTime', 'lastVisitTime', 'visitCount', 'createdAt', 'updatedAt'],
    tokenize: tokenizeForIndex,
    searchOptions: {
      tokenize: tokenizeQuery,
      fields: ['title', 'domain', 'url'],
      boost: { title: 3, domain: 2.4, url: 1.2 },
      prefix: true,
      fuzzy: (term: string) => term.length >= 5 && /^[a-z0-9]+$/.test(term) ? 0.15 : false,
      combineWith: 'OR',
    },
  });
}

function resultToRecord(result: SearchResult): HistoryRecord {
  const s = result as unknown as IndexedDocument;
  return {
    id: s.recordId,
    url: s.url,
    title: s.title,
    domain: s.domain,
    firstVisitTime: s.firstVisitTime,
    lastVisitTime: s.lastVisitTime,
    visitCount: s.visitCount,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

/** 同一个页面因为 utm / 分享参数等变成多条 URL 时，用同一把折叠键归到一行。 */
export function searchDedupeKey(url: string): string {
  const query = extractSearchQuery(url);
  if (query) {
    try {
      const host = new URL(url).hostname.replace(/^www\./i, '');
      return `search:${host}:${query.toLowerCase()}`;
    } catch {
      return `search:${query.toLowerCase()}`;
    }
  }
  return canonicalizeUrl(url);
}

export function dedupeSearchRecords(records: HistoryRecord[]): SearchHistoryRecord[] {
  interface Entry extends SearchHistoryRecord {
    /** 折叠前单条记录里的最高访问次数，用来挑选代表行。 */
    leadingVisitCount: number;
  }
  const map = new Map<string, Entry>();
  for (const record of records) {
    const key = searchDedupeKey(record.url);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...record, variants: 1, leadingVisitCount: record.visitCount });
      continue;
    }
    existing.variants += 1;
    existing.visitCount += record.visitCount;
    existing.firstVisitTime = Math.min(existing.firstVisitTime, record.firstVisitTime);
    existing.lastVisitTime = Math.max(existing.lastVisitTime, record.lastVisitTime);
    if (record.visitCount >= existing.leadingVisitCount) {
      // 用访问更多的那条 URL 当代表行，链接更可能是「正主」。
      existing.url = record.url;
      existing.title = record.title || existing.title;
      existing.domain = record.domain;
      existing.leadingVisitCount = record.visitCount;
    }
  }
  return Array.from(map.values()).map(({ leadingVisitCount: _ignored, ...entry }) => entry);
}

export interface SearchDataProvider {
  iterateAll(onBatch: (records: HistoryRecord[], processed: number) => Promise<void> | void, batchSize?: number): Promise<number>;
  list(query?: HistoryQuery): Promise<PagedResult<HistoryRecord>>;
}

export class HistorySearchService {
  private index: MiniSearch<IndexedDocument> | null = null;
  private buildPromise: Promise<void> | null = null;
  private indexedAt = 0;
  private semanticProvider: SemanticSearchProvider | null = null;

  constructor(private readonly provider: SearchDataProvider = historyService) {}

  setSemanticProvider(provider: SemanticSearchProvider | null): void {
    this.semanticProvider = provider;
  }

  getSemanticProvider(): SemanticSearchProvider | null {
    return this.semanticProvider;
  }

  get size(): number {
    return this.index?.documentCount ?? 0;
  }

  get isReady(): boolean {
    return this.index !== null;
  }

  get lastIndexedAt(): number {
    return this.indexedAt;
  }

  async buildIndex(force = false, onProgress?: (percent: number) => void): Promise<void> {
    if (this.buildPromise) {
      await this.buildPromise;
      if (!force) return;
    }
    if (this.index && !force) return;

    this.buildPromise = (async () => {
      const nextIndex = createMiniSearchInstance();
      const batchSize = 1000;
      const expectedTotal = (await this.provider.list({ limit: 1 })).total;
      let processed = 0;
      onProgress?.(0);
      await this.provider.iterateAll(async (records) => {
        nextIndex.addAll(records.map((record): IndexedDocument => ({
          id: record.url,
          recordId: record.id,
          url: record.url,
          title: record.title,
          domain: record.domain,
          firstVisitTime: record.firstVisitTime,
          lastVisitTime: record.lastVisitTime,
          visitCount: record.visitCount,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        })));
        processed += records.length;
        onProgress?.(expectedTotal > 0 ? Math.min(99, Math.round((processed / expectedTotal) * 100)) : 100);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }, batchSize);
      this.index = nextIndex;
      this.indexedAt = Date.now();
      onProgress?.(100);
    })();

    try {
      await this.buildPromise;
    } finally {
      this.buildPromise = null;
    }
  }

  async search(filters: SearchFilters & { mode?: SearchMode }, page: SearchPageOptions = {}): Promise<SearchPageResult> {
    const start = performance.now();
    const offset = Math.max(0, page.offset ?? 0);
    const limit = Math.min(Math.max(1, page.limit ?? 50), 500);
    const query = filters.query.trim();
    const domain = filters.domain?.trim() || undefined;
    const startTime = parseDateInputStart(filters.startDate ?? '');
    const endTime = parseDateInputEnd(filters.endDate ?? '');
    const matchesDateDomain = (record: Pick<HistoryRecord, 'domain' | 'lastVisitTime'>) =>
      (!domain || record.domain === domain) &&
      (startTime === undefined || record.lastVisitTime >= startTime) &&
      (endTime === undefined || record.lastVisitTime <= endTime);

    if (query && filters.mode === 'semantic' && this.semanticProvider) {
      const candidates = await this.provider.list({ limit: 100_000, sortBy: 'lastVisitTime', sortDirection: 'desc' });
      const filtered = candidates.items.filter(matchesDateDomain);
      const ranked = await this.semanticProvider.search(query, filtered);
      const deduped = dedupeSearchRecords(ranked);
      return {
        items: deduped.slice(offset, offset + limit),
        total: deduped.length,
        elapsedMs: performance.now() - start,
      };
    }

    if (!query) {
      const result = await this.provider.list({
        domain,
        startTime,
        endTime,
        sortBy: filters.sortBy === 'visitCount' ? 'visitCount' : 'lastVisitTime',
        sortDirection: 'desc',
        offset,
        limit,
      });
      return {
        items: result.items.map((record) => ({ ...record, variants: 1 })),
        total: result.total,
        elapsedMs: performance.now() - start,
      };
    }

    await this.buildIndex(false);
    const activeIndex = this.index!;
    const rawResults = activeIndex.search(query, {
      filter: (result) => matchesDateDomain(result as unknown as IndexedDocument),
    });
    // 同一个页面可能因为 utm / 分享参数被存成多条 URL，搜索结果按规范化链接折叠成一行。
    const records = dedupeSearchRecords(rawResults.map(resultToRecord));

    if (filters.sortBy === 'lastVisitTime') {
      records.sort((a, b) => b.lastVisitTime - a.lastVisitTime);
    } else if (filters.sortBy === 'visitCount') {
      records.sort((a, b) => b.visitCount - a.visitCount || b.lastVisitTime - a.lastVisitTime);
    }

    return {
      items: records.slice(offset, offset + limit),
      total: records.length,
      elapsedMs: performance.now() - start,
    };
  }
}

export const historySearchService = new HistorySearchService();
