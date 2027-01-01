import type { HistoryRecord } from '../types';
import { canonicalizeUrl, extractSearchQuery, isSearchEngineUrl } from './canonical';
import {
  buildRawTermCounts,
  cleanTitleForAnalysis,
  cosineSimilarity,
  normalizeVector,
  tokenize,
  topTerms,
} from './textFeatures';
import { computeValueScore } from './valueScore';
import { getLocalDayKey } from '../utils/date';
import {
  sumDailyDwellMaps,
  summarizeTodayDwell,
  type DailyDwellMap,
  type TodayDwellSource,
} from '../utils/dwell';

export interface EnrichedPage {
  canonicalUrl: string;
  url: string;
  title: string;
  domain: string;
  firstVisitTime: number;
  lastVisitTime: number;
  visitCount: number;
  dwellMs: number;
  dailyDwellMs: DailyDwellMap;
  activeDays: number;
  lastDwellDay?: string;
  isSearchPage: boolean;
  searchQuery: string | null;
  matchedQueries: string[];
  fromSearch: boolean;
  rawCounts: Map<string, number>;
  terms: string[];
  vector: Record<string, number>;
  baseVector: Record<string, number>;
  valueScore: number;
  valueReasons: string[];
}

export interface ClusterPageDraft {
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
}

export interface TopicAggregate {
  key: string;
  title: string;
  keywords: string[];
  centroid: Record<string, number>;
  pageCount: number;
  uniqueUrlCount: number;
  totalDwellMs: number;
  firstActiveAt: number;
  lastActiveAt: number;
  unresolvedSearches: number;
  topQueries: Array<{ query: string; count: number }>;
  heatScore: number;
  pages: ClusterPageDraft[];
}

export interface ClusterAnalysisResult {
  topics: TopicAggregate[];
  rawRecordCount: number;
  canonicalPageCount: number;
  nonSearchCanonicalCount: number;
  totalDwellMs: number;
  todayDwellMs: number;
  todayDwellExactMs: number;
  todayDwellLegacyMs: number;
  todayDwellSource: TodayDwellSource;
  topSearchQueries: string[];
  topKeywords: string[];
  topDomains: string[];
  topDwellTodayMs: number;
}

interface MutableCluster {
  pages: EnrichedPage[];
  centroidSums: Record<string, number>;
  centroid: Record<string, number>;
  domainSet: Set<string>;
  keywords: string[];
}

function hashKey(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function buildCanonicalPages(records: HistoryRecord[]): { pages: EnrichedPage[]; searchEvents: Array<{ query: string; time: number; count: number }> } {
  const map = new Map<string, EnrichedPage>();
  const searchEvents: Array<{ query: string; time: number; count: number }> = [];
  for (const record of records) {
    const q = extractSearchQuery(record.url);
    if (q) searchEvents.push({ query: q, time: record.lastVisitTime, count: 1 });
    const canonicalUrl = canonicalizeUrl(record.url);
    const searchQuery = extractSearchQuery(record.url);
    const isSearchPage = searchQuery !== null || isSearchEngineUrl(record.url);
    const existing = map.get(canonicalUrl);
    if (existing) {
      existing.firstVisitTime = Math.min(existing.firstVisitTime, record.firstVisitTime);
      existing.lastVisitTime = Math.max(existing.lastVisitTime, record.lastVisitTime);
      existing.visitCount += record.visitCount;
      existing.dwellMs += record.totalDwellMs ?? 0;
      existing.dailyDwellMs = sumDailyDwellMaps(existing.dailyDwellMs, record.dailyDwellMs) ?? {};
      existing.activeDays = Math.max(existing.activeDays, record.activeDays ?? 1);
      existing.lastDwellDay = [existing.lastDwellDay, record.lastDwellDay]
        .filter((item): item is string => Boolean(item))
        .sort()
        .at(-1);
      if (existing.title === existing.url && record.title && record.title !== record.url) existing.title = record.title;
      if (record.url.length < existing.url.length) existing.url = record.url;
    } else {
      map.set(canonicalUrl, {
        canonicalUrl,
        url: record.url,
        title: record.title || record.url,
        domain: record.domain || new URL(record.url).hostname,
        firstVisitTime: record.firstVisitTime,
        lastVisitTime: record.lastVisitTime,
        visitCount: record.visitCount,
        dwellMs: record.totalDwellMs ?? 0,
        dailyDwellMs: record.dailyDwellMs ? { ...record.dailyDwellMs } : {},
        activeDays: record.activeDays ?? 1,
        lastDwellDay: record.lastDwellDay,
        isSearchPage,
        searchQuery,
        matchedQueries: [],
        fromSearch: false,
        rawCounts: new Map(),
        terms: [],
        vector: {},
        baseVector: {},
        valueScore: 0,
        valueReasons: [],
      });
    }
  }

  searchEvents.sort((a, b) => a.time - b.time);
  const all = Array.from(map.values()).sort((a, b) => a.firstVisitTime - b.firstVisitTime || a.canonicalUrl.localeCompare(b.canonicalUrl));
  for (const item of all) {
    if (item.isSearchPage) continue;
    const raw = buildRawTermCounts({ title: item.title, domain: item.domain });
    item.rawCounts = raw;
    item.terms = Array.from(raw.keys());
    const queryMatches = searchEvents
      .filter((event) => event.time <= item.firstVisitTime + 60_000 && item.firstVisitTime - event.time <= 15 * 60_000)
      .slice(-4)
      .map((event) => event.query);
    item.matchedQueries = Array.from(new Set(queryMatches)).reverse().slice(0, 4);
    item.fromSearch = item.matchedQueries.length > 0;
    const primaryQuery = item.matchedQueries[0] ?? null;
    const counts = buildRawTermCounts({ title: item.title, domain: item.domain, searchQuery: primaryQuery });
    item.rawCounts = counts;
    item.terms = Array.from(counts.keys());
    const vec: Record<string, number> = {};
    for (const [term, weight] of counts.entries()) vec[term] = 1 + Math.log(weight);
    item.baseVector = normalizeVector(vec);

    const value = computeValueScore({
      dwellMs: item.dwellMs,
      visitCount: item.visitCount,
      fromSearch: item.fromSearch,
      activeDays: item.activeDays,
    });
    item.valueScore = value.score;
    item.valueReasons = value.reasons;
  }
  return { pages: all, searchEvents };
}

export function analyzeHistory(records: HistoryRecord[], now = Date.now()): ClusterAnalysisResult {
  const { pages: allCanonical, searchEvents } = buildCanonicalPages(records);
  const nonSearch = allCanonical.filter((page) => !isSearchEngineUrl(page.canonicalUrl) && !page.isSearchPage);
  const totalDwellMs = allCanonical.reduce((sum, item) => sum + item.dwellMs, 0);
  const todayDwell = summarizeTodayDwell(nonSearch, now);
  const todayDwellMs = todayDwell.ms;
  const todayDwellSource = todayDwell.source;

  if (nonSearch.length === 0) {
    const queryCounts = countQueries(searchEvents);
    return {
      topics: [],
      rawRecordCount: records.length,
      canonicalPageCount: allCanonical.length,
      nonSearchCanonicalCount: 0,
      totalDwellMs,
      todayDwellMs,
      todayDwellExactMs: todayDwell.exactMs,
      todayDwellLegacyMs: todayDwell.legacyMs,
      todayDwellSource,
      topSearchQueries: queryCountsArray(queryCounts).slice(0, 5).map((item) => item.query),
      topKeywords: [],
      topDomains: topDomainSummary(nonSearch),
      topDwellTodayMs: todayDwellMs,
    };
  }

  // IDF weighting to down-weight ubiquitous words across browsing history.
  const df = new Map<string, number>();
  for (const page of nonSearch) {
    for (const term of page.terms) df.set(term, (df.get(term) ?? 0) + 1);
  }
  const idf = new Map<string, number>();
  for (const [term, count] of df.entries()) idf.set(term, Math.log(1 + nonSearch.length / (1 + count)));
  for (const page of nonSearch) {
    const weighted: Record<string, number> = {};
    for (const [term, weight] of page.rawCounts.entries()) {
      weighted[term] = (1 + Math.log(weight)) * (idf.get(term) ?? 1);
    }
    page.vector = normalizeVector(weighted);
  }

  const ordered = [...nonSearch].sort((a, b) => b.lastVisitTime - a.lastVisitTime || b.valueScore - a.valueScore);
  const clusters: MutableCluster[] = [];

  const recalcCluster = (cluster: MutableCluster) => {
    const nextSums: Record<string, number> = {};
    const termTotals = new Map<string, number>();
    for (const page of cluster.pages) {
      const w = 1 + Math.min(2, Math.log2(1 + page.dwellMs / 30_000)) + page.valueScore / 150;
      for (const [term, value] of Object.entries(page.vector)) {
        nextSums[term] = (nextSums[term] ?? 0) + value * w;
      }
      for (const [term, rawWeight] of page.rawCounts.entries()) {
        termTotals.set(term, (termTotals.get(term) ?? 0) + rawWeight * w * (idf.get(term) ?? 1));
      }
    }
    cluster.centroidSums = nextSums;
    cluster.centroid = normalizeVector(nextSums);
    cluster.domainSet = new Set(cluster.pages.map((p) => p.domain));
    cluster.keywords = Array.from(termTotals.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([term]) => term)
      .filter((term) => !isLowValueKeyword(term))
      .slice(0, 6);
    if (cluster.keywords.length === 0) cluster.keywords = topTerms(cluster.centroid, 5);
  };

  for (const page of ordered) {
    let best: MutableCluster | null = null;
    let bestScore = 0;
    const pageTerms = new Set(topTerms(page.vector, 8));
    for (const cluster of clusters) {
      const cos = cosineSimilarity(page.vector, cluster.centroid);
      const sharedTerms = cluster.keywords.filter((term) => pageTerms.has(term)).length;
      const sameDomain = cluster.domainSet.has(page.domain);
      const queryTokens = new Set(page.matchedQueries.flatMap((q) => tokenize(q)));
      const queryOverlap = cluster.keywords.some((kw) => queryTokens.has(kw)) ? 1 : 0;
      const score =
        cos +
        Math.min(0.12, sharedTerms * 0.03) +
        (sameDomain && sharedTerms >= 1 ? 0.05 : 0) +
        (queryOverlap ? 0.08 : 0);
      const matched = cos >= 0.26 || (score >= 0.25 && (sharedTerms >= 1 || queryOverlap === 1)) || (sharedTerms >= 2 && score >= 0.2);
      if (matched && score > bestScore) {
        best = cluster;
        bestScore = score;
      }
    }
    if (best) {
      best.pages.push(page);
      recalcCluster(best);
    } else {
      const cluster: MutableCluster = { pages: [page], centroidSums: {}, centroid: {}, domainSet: new Set(), keywords: [] };
      recalcCluster(cluster);
      clusters.push(cluster);
    }
  }

  // Consolidate tiny single-page fragments into strongly related neighbours.
  for (let i = clusters.length - 1; i >= 0; i -= 1) {
    const cluster = clusters[i]!;
    if (cluster.pages.length !== 1) continue;
    let target: MutableCluster | null = null;
    let targetSim = 0.3;
    for (let j = 0; j < clusters.length; j += 1) {
      if (i === j) continue;
      const other = clusters[j]!;
      if (other.pages.length < cluster.pages.length && other.pages.length < 2) continue;
      const sim = cosineSimilarity(cluster.centroid, other.centroid);
      const shared = cluster.keywords.filter((kw) => other.keywords.includes(kw)).length;
      if (sim >= targetSim || (shared >= 2 && sim >= 0.22)) {
        target = other;
        targetSim = sim;
      }
    }
    if (target) {
      target.pages.push(cluster.pages[0]!);
      recalcCluster(target);
      clusters.splice(i, 1);
    }
  }

  const queryCounts = countQueries(searchEvents);
  const clusterQueryMap = new Map<MutableCluster, Map<string, number>>();
  for (const [query, count] of queryCounts.entries()) {
    const qTokens = new Set(tokenize(query));
    if (qTokens.size === 0) continue;
    let bestCluster: MutableCluster | null = null;
    let bestOverlap = 0;
    for (const cluster of clusters) {
      const kwSet = new Set([...cluster.keywords, ...topTerms(cluster.centroid, 10)]);
      let overlap = 0;
      for (const t of qTokens) if (kwSet.has(t)) overlap += 1;
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestCluster = cluster;
      }
    }
    if (bestCluster) {
      const map = clusterQueryMap.get(bestCluster) ?? new Map<string, number>();
      map.set(query, (map.get(query) ?? 0) + count);
      clusterQueryMap.set(bestCluster, map);
    }
  }

  const usedKeys = new Set<string>();
  const topics: TopicAggregate[] = clusters.map((cluster) => {
    const sortedPages = [...cluster.pages].sort((a, b) => b.valueScore - a.valueScore || b.lastVisitTime - a.lastVisitTime);
    const centroid = cluster.centroid;
    const drafts: ClusterPageDraft[] = sortedPages.map((page, index) => ({
      url: page.url,
      canonicalUrl: page.canonicalUrl,
      title: page.title,
      domain: page.domain,
      similarity: Number(cosineSimilarity(page.vector, centroid).toFixed(4)),
      valueScore: page.valueScore,
      valueReasons: page.valueReasons,
      dwellMs: page.dwellMs,
      visitCount: page.visitCount,
      lastVisitTime: page.lastVisitTime,
      searchQueries: page.matchedQueries,
      isKeyPage: index < 3,
      isSearchPage: false,
    }));
    // Include attached search pages as evidence rows at the end so context is traceable.
    const relatedSearches = allCanonical.filter(
      (item) => item.isSearchPage && item.searchQuery && (clusterQueryMap.get(cluster)?.has(item.searchQuery) ?? false),
    );
    for (const sp of relatedSearches.slice(0, 8)) {
      drafts.push({
        url: sp.url,
        canonicalUrl: sp.canonicalUrl,
        title: `搜索：${sp.searchQuery}`,
        domain: sp.domain,
        similarity: 1,
        valueScore: 5,
        valueReasons: ['检索词证据'],
        dwellMs: sp.dwellMs,
        visitCount: sp.visitCount,
        lastVisitTime: sp.lastVisitTime,
        searchQueries: sp.searchQuery ? [sp.searchQuery] : [],
        isKeyPage: false,
        isSearchPage: true,
      });
    }

    const queries = Array.from((clusterQueryMap.get(cluster) ?? new Map<string, number>()).entries())
      .map(([query, count]) => ({ query, count }))
      .sort((a, b) => b.count - a.count || a.query.localeCompare(b.query));

    let unresolvedSearches = 0;
    for (const item of queries) {
      if (item.count >= 2) unresolvedSearches += item.count - 1;
    }
    // Sessions with multiple searches for related sub-queries but shallow reading.
    if (queries.length >= 2 && cluster.pages.some((p) => p.dwellMs > 0 && p.dwellMs < 20_000)) {
      unresolvedSearches += 1;
    }

    const topKeywords = cluster.keywords.slice(0, 3);
    const titleKeywords = topKeywords.slice(0, 2).join(' · ') || cleanTitleForAnalysis(sortedPages[0]!.title).slice(0, 24);
    const rawKeySeed = [...topKeywords].sort().join('|') || sortedPages[0]!.domain;
    let key = `t_${hashKey(rawKeySeed)}`;
    let suffix = 2;
    while (usedKeys.has(key)) key = `t_${hashKey(rawKeySeed)}_${suffix++}`;
    usedKeys.add(key);

    const lastActiveAt = Math.max(...cluster.pages.map((p) => p.lastVisitTime));
    const firstActiveAt = Math.min(...cluster.pages.map((p) => p.firstVisitTime));
    const totalDwell = cluster.pages.reduce((sum, p) => sum + p.dwellMs, 0);
    const visitSum = cluster.pages.reduce((sum, p) => sum + p.visitCount, 0);
    const ageDays = Math.max(0, (now - lastActiveAt) / 86_400_000);
    const heatScore = Math.round(
      Math.exp((-ageDays * Math.LN2) / 10) *
        (Math.log2(1 + cluster.pages.length) * 20 + Math.log2(1 + visitSum) * 10 + Math.min(30, totalDwell / 60_000) * 2),
    );

    return {
      key,
      title: titleKeywords.slice(0, 36),
      keywords: cluster.keywords.slice(0, 5),
      centroid,
      pageCount: visitSum,
      uniqueUrlCount: cluster.pages.length,
      totalDwellMs: totalDwell,
      firstActiveAt,
      lastActiveAt,
      unresolvedSearches,
      topQueries: queries.slice(0, 5),
      heatScore,
      pages: drafts,
    };
  });

  topics.sort((a, b) => b.heatScore - a.heatScore || b.lastActiveAt - a.lastActiveAt);

  const globalTermCounts = new Map<string, number>();
  for (const page of nonSearch) {
    for (const [term, weight] of page.rawCounts.entries()) {
      globalTermCounts.set(term, (globalTermCounts.get(term) ?? 0) + weight);
    }
  }

  return {
    topics,
    rawRecordCount: records.length,
    canonicalPageCount: allCanonical.length,
    nonSearchCanonicalCount: nonSearch.length,
    totalDwellMs,
    todayDwellMs,
    todayDwellExactMs: todayDwell.exactMs,
    todayDwellLegacyMs: todayDwell.legacyMs,
    todayDwellSource,
    topSearchQueries: queryCountsArray(queryCounts).slice(0, 5).map((item) => item.query),
    topKeywords: Array.from(globalTermCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([term]) => term),
    topDomains: topDomainSummary(nonSearch),
    topDwellTodayMs: todayDwellMs,
  };
}

function isLowValueKeyword(term: string): boolean {
  return /^\d+$/.test(term);
}

function countQueries(events: Array<{ query: string; count: number }>): Map<string, number> {
  const map = new Map<string, number>();
  const normalized = new Map<string, string>();
  for (const event of events) {
    const key = event.query.toLowerCase().replace(/\s+/g, ' ').trim();
    normalized.set(key, event.query.trim());
    map.set(key, (map.get(key) ?? 0) + event.count);
  }
  return new Map(Array.from(map.entries()).map(([k, v]) => [normalized.get(k)!, v]));
}

function queryCountsArray(map: Map<string, number>): Array<{ query: string; count: number }> {
  return Array.from(map.entries())
    .map(([query, count]) => ({ query, count }))
    .sort((a, b) => b.count - a.count || a.query.localeCompare(b.query));
}

function topDomainSummary(pages: EnrichedPage[]): string[] {
  const counts = new Map<string, number>();
  for (const page of pages) counts.set(page.domain, (counts.get(page.domain) ?? 0) + page.visitCount);
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([domain]) => domain);
}

export function localDayKey(ts: number): string {
  return getLocalDayKey(ts);
}
