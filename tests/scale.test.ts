import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { createServicesForDatabase } from '../services/historyService';
import { HistorySearchService } from '../search/searchService';
import { buildJsonExportBlob } from '../backup/jsonExport';

describe('large dataset handling', () => {
  it('deduplicates, paginates, indexes and exports 10,000+ records without data loss', async () => {
    const db = new WebMemoryDatabase(`scale-test-${Date.now()}`);
    try {
      const service = createServicesForDatabase(db);
      const now = Date.now();
      const records = Array.from({ length: 12_000 }, (_, i) => ({
        url: `https://site${i % 120}.example.com/article/${i}`,
        title: i === 11_999 ? 'SuperUniqueFinalArticle 终极指南' : `技术文章 第 ${i} 篇`,
        lastVisitTime: now - (12_000 - i) * 1000,
        visitCount: (i % 5) + 1,
      }));
      const startedAt = performance.now();
      await service.upsertBatch(records.slice(0, 6000));
      await service.upsertBatch(records.slice(6000));
      // Re-upsert overlapping half with higher visit counts to verify idempotence.
      await service.upsertBatch(records.slice(5000, 10_000));

      const stats = await service.getStats();
      expect(stats.totalRecords).toBe(12_000);

      const page = await service.list({ limit: 200, offset: 11_800, sortBy: 'lastVisitTime', sortDirection: 'asc' });
      expect(page.items).toHaveLength(200);
      expect(page.items.at(-1)?.url).toBe(records[11_999]!.url);

      const search = new HistorySearchService(service);
      await search.buildIndex();
      const hits = await search.search({ query: '终极指南' });
      expect(hits.total).toBe(1);
      expect(hits.items[0]?.url).toBe(records[11_999]!.url);

      const all = await service.getAll();
      const exported = await buildJsonExportBlob(all);
      const parsed = JSON.parse(await exported.blob.text()) as { recordCount: number; records: unknown[] };
      expect(parsed.recordCount).toBe(12_000);
      expect(parsed.records).toHaveLength(12_000);
      expect(performance.now() - startedAt).toBeLessThan(15_000);
    } finally {
      db.close();
      await db.delete();
    }
  }, 60_000);
});
