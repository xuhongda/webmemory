import { describe, expect, it } from 'vitest';
import { HistorySearchService, tokenizeForIndex, tokenizeQuery } from '../search/searchService';
import { createHighlightSegments } from '../search/highlight';
import type { HistoryQuery, HistoryRecord } from '../types';

function record(partial: Partial<HistoryRecord> & Pick<HistoryRecord, 'url' | 'title' | 'domain'>): HistoryRecord {
  return {
    id: partial.id ?? Math.floor(Math.random() * 1_000_000),
    firstVisitTime: partial.firstVisitTime ?? partial.lastVisitTime ?? 1000,
    lastVisitTime: partial.lastVisitTime ?? 1000,
    visitCount: partial.visitCount ?? 1,
    createdAt: 1000,
    updatedAt: 1000,
    ...partial,
  };
}

const fixture: HistoryRecord[] = [
  record({ url: 'https://github.com/vuejs/core', title: 'Vue 核心框架源码', domain: 'github.com', lastVisitTime: 3_000, visitCount: 12 }),
  record({ url: 'https://developer.mozilla.org/zh-CN/docs/Web/API', title: 'Web API 浏览器接口文档', domain: 'developer.mozilla.org', lastVisitTime: 2_000, visitCount: 4 }),
  record({ url: 'https://www.typescriptlang.org/docs', title: 'TypeScript Handbook', domain: 'typescriptlang.org', lastVisitTime: 1_000, visitCount: 7 }),
];

function createProvider(records = fixture) {
  return {
    async iterateAll(callback: (batch: HistoryRecord[], processed: number) => Promise<void> | void, batchSize = 1000) {
      let processed = 0;
      for (let i = 0; i < records.length; i += batchSize) {
        const batch = records.slice(i, i + batchSize);
        processed += batch.length;
        await callback(batch, processed);
      }
      return processed;
    },
    async list(query: HistoryQuery = {}) {
      const filtered = records.filter((item) =>
        (!query.domain || item.domain === query.domain) &&
        (query.startTime === undefined || item.lastVisitTime >= query.startTime) &&
        (query.endTime === undefined || item.lastVisitTime <= query.endTime));
      return { items: filtered.slice(query.offset ?? 0, (query.offset ?? 0) + (query.limit ?? 50)), total: filtered.length, hasMore: false };
    },
  };
}

describe('MiniSearch local search', () => {
  it('tokenizes Chinese phrases and domain segments', () => {
    expect(tokenizeForIndex('Vue 框架 github.com')).toContain('框架');
    expect(tokenizeForIndex('github.com')).toEqual(expect.arrayContaining(['github.com', 'github', 'com']));
    expect(tokenizeQuery('人工智能')).toContain('人工');
  });

  it('searches Chinese titles, URLs and domains with highlights', async () => {
    const service = new HistorySearchService(createProvider());
    await service.buildIndex();

    const chinese = await service.search({ query: '框架' });
    expect(chinese.total).toBe(1);
    expect(chinese.items[0]?.domain).toBe('github.com');

    const domain = await service.search({ query: 'mozilla' });
    expect(domain.total).toBe(1);
    expect(domain.items[0]?.domain).toBe('developer.mozilla.org');

    const segments = createHighlightSegments(chinese.items[0]!.title, '框架');
    expect(segments.filter((s) => s.highlighted).map((s) => s.text)).toContain('框架');
    expect(segments.map((s) => s.text).join('')).toBe(chinese.items[0]!.title);
  });

  it('applies date and domain filters and sorts results', async () => {
    const service = new HistorySearchService(createProvider());
    await service.buildIndex();
    const result = await service.search({ query: 'docs', domain: 'typescriptlang.org', sortBy: 'visitCount' });
    expect(result.total).toBe(1);
    expect(result.items[0]?.title).toBe('TypeScript Handbook');

    const filteredOut = await service.search({ query: 'docs', startDate: '2099-01-01' });
    expect(filteredOut.total).toBe(0);
  });

  it('escapes regex characters in highlight queries', () => {
    const input = '使用 C++ [guide] 教程';
    const segments = createHighlightSegments(input, 'C++');
    expect(segments.map((s) => s.text).join('')).toBe(input);
  });
});
