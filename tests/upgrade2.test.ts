import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { WebMemoryDatabase, DATABASE_SCHEMA_VERSION } from '../database/db';
import { tokenize, tokenizeWeighted, buildRawTermCounts } from '../analysis/textFeatures';
import { buildInterestProfile } from '../analysis/interestProfile';
import { makeExternalId, rerankStoredCandidates, scoreCandidates } from '../analysis/discoveryScoring';
import { buildActivityBrief } from '../analysis/activityBrief';
import { InsightService } from '../services/insightService';
import { DiscoveryService } from '../services/discoveryService';
import { HistorySearchService, type SearchDataProvider } from '../search/searchService';
import { createServicesForDatabase } from '../services/historyService';
import type { HistoryRecord, RecommendationRecord, TopicBundle } from '../types';

const dbs: WebMemoryDatabase[] = [];
function makeDb(name: string) {
  const db = new WebMemoryDatabase(`${name}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
  dbs.push(db);
  return db;
}

afterEach(async () => {
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

function rec(id: number, url: string, title: string, lastVisitTime: number, extra: Partial<HistoryRecord> = {}): HistoryRecord {
  const domain = new URL(url).hostname;
  return { id, url, title, domain, firstVisitTime: lastVisitTime, lastVisitTime, visitCount: 1, createdAt: lastVisitTime, updatedAt: lastVisitTime, ...extra };
}

function bundle(topicKey: string, title: string, keywords: string[], centroid: Record<string, number>, lastActiveAt: number): TopicBundle {
  return {
    topic: {
      id: 1, key: topicKey, title, keywords, centroid, status: 'active', goalNote: '',
      firstActiveAt: lastActiveAt - 3600_000, lastActiveAt, pageCount: 4, uniqueUrlCount: 4,
      totalDwellMs: 600_000, unresolvedSearches: 0, heatScore: 60, topQueries: [], createdAt: lastActiveAt, updatedAt: lastActiveAt,
    },
    pages: [
      { id: 1, topicId: 1, url: `https://docs.example.com/${topicKey}`, canonicalUrl: `https://docs.example.com/${topicKey}`, title, domain: 'docs.example.com', similarity: 1, valueScore: 70, valueReasons: [], dwellMs: 200_000, visitCount: 2, lastVisitTime: lastActiveAt, searchQueries: [], isKeyPage: true, isSearchPage: false, updatedAt: lastActiveAt },
    ],
  };
}

describe('2.0 tokenizer and interest signal quality', () => {
  it('keeps core term 向量 and weights real segmenter words above cross-word bigram fragments', () => {
    expect(tokenize('Milvus 向量数据库索引对比')).toContain('向量');
    const weighted = tokenizeWeighted('向量数据库');
    expect(weighted.get('向量')).toBe(1);
    expect(weighted.get('量数')).toBe(0.4);
    const counts = buildRawTermCounts({ title: 'Milvus 向量数据库索引', domain: '' });
    expect(counts.get('向量')).toBeGreaterThan(counts.get('量数') ?? 0);
  });

  it('attaches confidence and evidence to inferred and user-specified interests', () => {
    const now = Date.now();
    const profile = buildInterestProfile([bundle('t_vec', '向量数据库', ['向量', '数据库'], { '向量': 0.6, '数据库': 0.4 }, now - 3600_000)], {}, { customInterests: ['Rust'] });
    const inferred = profile.topicVectors.find((t) => t.key === 't_vec')!;
    const custom = profile.topicVectors.find((t) => t.key.startsWith('custom_'))!;
    expect(inferred.confidence).toBeGreaterThan(0);
    expect(inferred.confidence).toBeLessThan(1);
    expect(inferred.evidence).toBeTruthy();
    expect(custom.confidence).toBe(1);
  });
});

describe('2.0 discovery precision, dedupe and instant reranking', () => {
  const now = Date.now();
  const profile = buildInterestProfile([bundle('t_vec', '向量数据库', ['向量', '数据库'], { '向量': 0.7, '数据库': 0.3 }, now - 3600_000)]);

  it('blocks fresh low-relevance RSS items and low-quality paths, and removes cross-domain near-dup titles', () => {
    const base = { summary: '', sourceType: 'rss' as const, sourceTitle: 'S' };
    const items = [
      { ...base, externalId: 'fresh-noise', url: 'https://a.example.com/tag/daily', title: '向量相关标签聚合页', sourceDomain: 'docs.example.com', publishedAt: now - 60_000 },
      { ...base, externalId: 'noise-fresh', url: 'https://b.example.com/p1', title: '今日新鲜推荐合集汇总大全', sourceDomain: 'docs.example.com', publishedAt: now - 60_000 },
      { ...base, externalId: 'good-1', url: 'https://c.example.com/g1', title: '向量数据库索引内存占用优化实践', summary: '向量索引压缩与召回率实测', sourceDomain: 'c.example.com', publishedAt: now - 2 * 86_400_000 },
      { ...base, externalId: 'good-dup', url: 'https://d.example.com/g1-copy', title: '向量数据库索引内存占用优化实践！', summary: '转载版本', sourceDomain: 'd.example.com', publishedAt: now - 3600_000 },
    ];
    const scored = scoreCandidates(items, profile, new Set(), now);
    expect(scored.map((s) => s.externalId)).toEqual(['good-1']);
    expect(scored[0]!.reasons).toHaveLength(1);
    expect(scored[0]!.reasons[0]).not.toMatch(/[%％]|评分|相关度/);
  });

  it('immediately reorders stored candidates when custom interests or read status change, without network refresh', () => {
    const makeStored = (externalId: string, title: string, score: number): RecommendationRecord => ({
      externalId, url: `https://blog.example.com/${externalId}`, title, summary: '文章摘要内容', sourceTitle: 'B', sourceDomain: 'blog.example.com',
      publishedAt: now - 2 * 86_400_000, sourceType: 'rss', score, reasons: ['与你相关'], fetchedAt: now,
    });
    const stored = [makeStored('vec', '向量数据库检索索引原理', 60), makeStored('rust', 'Rust 异步编程运行时实践', 55)];
    const emptyProfile = buildInterestProfile([]);
    const initial = rerankStoredCandidates(stored, emptyProfile, new Set(), now);
    expect(initial[0]!.externalId).toBe('vec');

    const rustProfile = buildInterestProfile([], {}, { customInterests: ['Rust 异步编程'] });
    const reranked = rerankStoredCandidates(stored, rustProfile, new Set(), now);
    expect(reranked[0]!.externalId).toBe('rust');
    expect(reranked[0]!.score).toBeGreaterThan(initial.find((i) => i.externalId === 'rust')!.score);

    const afterRead = rerankStoredCandidates(stored, rustProfile, new Set(['https://blog.example.com/rust']), now);
    expect(afterRead.some((i) => i.externalId === 'rust')).toBe(false);
  });

  it('keeps gate-passing moderately relevant items even when diluted profile terms push raw score below 30', () => {
    const diluted = bundle(
      't_mix',
      'title · dwell',
      ['title', 'dwell', 'memory', 'focus', 'webmemory'],
      { alpha: 0.25, memory: 0.38, title: 0.54, webmemory: 0.36, dwell: 0.4, focus: 0.28 },
      now - 3600_000,
    );
    const profile = buildInterestProfile([diluted], {});
    const candidates = [
      { externalId: 'alpha-rec', url: 'https://blog.example.com/alpha-memory-post', title: 'Alpha Memory 本地检索深度解析', summary: 'Alpha 与 Memory 延伸内容', sourceTitle: '本地测试订阅源', sourceDomain: 'blog.example.com', publishedAt: now, sourceType: 'rss' as const },
      { externalId: 'bake-rec', url: 'https://blog.example.com/baking-post', title: '完全无关的烘焙点心制作流程', summary: '面粉与烤箱', sourceTitle: '本地测试订阅源', sourceDomain: 'baking.example.com', publishedAt: now, sourceType: 'rss' as const },
    ];
    const scored = scoreCandidates(candidates, profile, new Set(), now);
    expect(scored.some((item) => item.title.includes('Alpha Memory'))).toBe(true);
    expect(scored.some((item) => item.title.includes('烘焙'))).toBe(false);
  });
});

describe('2.0 dashboard 10-second activity brief', () => {
  it('summarizes deduped today pages and computes topic share shifts between recent and previous 7 days', async () => {
    // 用例用 now-1h/2h/3h 的访问算「今天」，直接取 Date.now() 在凌晨 0-3 点会跨过零点，
    // todayPageCount 变成 0（与产品无关的时区依赖假失败）。锚定到当天中午保证稳定。
    const anchor = new Date();
    anchor.setHours(12, 0, 0, 0);
    const now = anchor.getTime();
    const records = [
      rec(1, 'https://milvus.io/a?utm_source=x', 'Milvus 向量数据库文档', now - 2 * 3600_000),
      rec(2, 'https://milvus.io/a', 'Milvus 向量数据库文档', now - 3600_000),
      rec(3, 'https://milvus.io/b', '向量数据库索引选型', now - 3 * 3600_000),
      rec(4, 'https://qdrant.tech/c', 'Qdrant 向量检索文档', now - 9 * 86_400_000),
    ];
    const bundles = [
      bundle('t_vec', '向量数据库', ['向量', '数据库'], { '向量': 0.8, '数据库': 0.6, 'milvus': 0.4 }, now - 3600_000),
    ];
    bundles[0]!.pages.push(
      { ...bundles[0]!.pages[0]!, id: 2, url: 'https://milvus.io/a', canonicalUrl: 'https://milvus.io/a', domain: 'milvus.io' },
      { ...bundles[0]!.pages[0]!, id: 3, url: 'https://qdrant.tech/c', canonicalUrl: 'https://qdrant.tech/c', domain: 'qdrant.tech' },
    );
    const brief = buildActivityBrief(records, bundles, now);
    expect(brief.todayPageCount).toBe(2);
    expect(brief.interestShifts.length).toBe(1);
    expect(brief.interestShifts[0]!.direction).toBe('rising');
    expect(buildActivityBrief(records.slice(0, 3), bundles, now).interestShifts[0]!.direction).toBe('new');
    expect(brief.headline).toContain('向量数据库');

    // Service integration returns activity in both fresh rebuild and cached path.
    const db = makeDb('brief');
    const history = createServicesForDatabase(db);
    await history.upsertBatch(records.map(({ url, title, firstVisitTime, lastVisitTime, visitCount, totalDwellMs }) => ({ url, title, firstVisitTime, lastVisitTime, visitCount, totalDwellMs })));
    const service = new InsightService(db);
    const fresh = await service.getDashboardData(true);
    expect(fresh.activity.todayPageCount).toBeGreaterThanOrEqual(1);
    const cached = await service.getDashboardData(false);
    expect(cached.activity.headline).toBeTruthy();
    expect(db.verno).toBe(DATABASE_SCHEMA_VERSION);
    expect(DATABASE_SCHEMA_VERSION).toBe(5);
  });
});

describe('2.0 discovery service overview live rerank and semantic search interface', () => {
  it('rescores stored recommendations in getOverview when user updates custom interests', async () => {
    const db = makeDb('liveRerank');
    const now = Date.now();
    await db.recommendations.bulkPut([
      { externalId: 'e_vec', url: 'https://b.example.com/vec', title: '向量数据库索引原理', summary: '向量数据库索引优化', sourceTitle: 'T', sourceDomain: 'b.example.com', publishedAt: now, sourceType: 'rss', score: 55, reasons: ['r'], fetchedAt: now },
      { externalId: 'e_rust', url: 'https://b.example.com/rust', title: 'Rust 异步编程运行时深度解析', summary: 'Rust async runtime', sourceTitle: 'T', sourceDomain: 'b.example.com', publishedAt: now, sourceType: 'rss', score: 54, reasons: ['r'], fetchedAt: now },
    ]);
    const service = new DiscoveryService(db);
    const first = await service.getOverview();
    expect(first.recommendations[0]!.externalId).toBe('e_vec');

    await service.updatePreferences({ customInterests: ['Rust 异步编程'] });
    const second = await service.getOverview();
    expect(second.recommendations[0]!.externalId).toBe('e_rust');
    expect(second.topInterests?.[0]).toMatchObject({ title: 'Rust 异步编程', confidence: 1 });
  });

  it('reserves a pluggable semantic provider behind a unified search interface without altering keyword search', async () => {
    const all: HistoryRecord[] = [
      rec(1, 'https://a.com/1', 'Alpha Memory', 1000),
      rec(2, 'https://b.com/2', 'Unrelated page', 2000),
    ];
    const provider: SearchDataProvider = {
      async iterateAll(onBatch) { await onBatch(all, all.length); return all.length; },
      async list() { return { items: all, total: all.length, hasMore: false }; },
    };
    const search = new HistorySearchService(provider);
    const keyword = await search.search({ query: 'Alpha' });
    expect(keyword.total).toBe(1);

    search.setSemanticProvider({
      id: 'mock-local-embeddings',
      search: (_query, candidates) => [...candidates].sort((a, b) => b.lastVisitTime - a.lastVisitTime),
    });
    const semantic = await search.search({ query: 'Memory', mode: 'semantic' }, { offset: 0, limit: 1 });
    expect(semantic.total).toBe(2);
    expect(semantic.items[0]!.url).toBe('https://b.com/2');
    expect(search.getSemanticProvider()?.id).toBe('mock-local-embeddings');
  });
});
