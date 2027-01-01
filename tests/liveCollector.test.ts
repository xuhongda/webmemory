import { describe, expect, it } from 'vitest';
import { createLiveVisitQueue } from '../collectors/liveCollector';
import type { HistorySearchItem } from '../collectors/historyCollector';

describe('MV3 live visit queue', () => {
  it('starts processing immediately without timers and serializes bursts', async () => {
    const seen: string[] = [];
    const queue = createLiveVisitQueue({
      async recordItems(items: HistorySearchItem[]) {
        for (const item of items) {
          seen.push(`${item.url}:${item.visitCount ?? 'missing'}`);
        }
        return { added: items.length, updated: 0 };
      },
    });
    queue.push({ id: '1', url: 'https://example.com/a', title: 'A', visitCount: 2 });
    queue.push({ id: '2', url: 'https://example.com/b', title: 'B', visitCount: 1 });
    queue.push({ id: '1', url: 'https://example.com/a', title: 'A2', visitCount: 3 });
    await queue.flush();
    expect(seen).toEqual(['https://example.com/a:2', 'https://example.com/b:1', 'https://example.com/a:3']);
  });

  it('runs immediate reconciliation after live writes', async () => {
    const calls: string[] = [];
    const queue = createLiveVisitQueue({
      async recordItems() { calls.push('write'); return { added: 1, updated: 0 }; },
      async syncIncremental() { calls.push('sync'); return { fetched: 0, valid: 0, skippedExcluded: 0, added: 0, updated: 0, syncedAt: 1 }; },
    });
    queue.push({ id: '1', url: 'https://example.com/a' });
    await queue.flush();
    expect(calls).toEqual(['write', 'sync']);
  });
});
