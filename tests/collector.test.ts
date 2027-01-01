import { describe, expect, it } from 'vitest';
import { createHistoryCollector, historyItemToInput, type CollectorStore, type HistorySource } from '../collectors/historyCollector';
import { DEFAULT_SETTINGS, type AppSettings, type HistoryInput } from '../types';
import { isDomainExcluded, normalizeDomainRule } from '../utils/url';

function createMemoryStore(overrides: Partial<AppSettings> = {}) {
  const stored = new Map<string, HistoryInput>();
  let settings: AppSettings = { ...DEFAULT_SETTINGS, ...overrides };
  const store: CollectorStore = {
    async upsertBatch(records) {
      let added = 0;
      let updated = 0;
      for (const record of records) {
        if (stored.has(record.url)) updated += 1;
        else added += 1;
        stored.set(record.url, record);
      }
      return { added, updated };
    },
    async getSettings() {
      return { ...settings, excludedDomains: [...settings.excludedDomains] };
    },
    async updateSettings(patch) {
      settings = { ...settings, ...patch };
      return settings;
    },
  };
  return { store, stored, getSettings: () => settings };
}

describe('history collector', () => {
  it('normalizes URLs, domains, titles and rejects non-web URLs', () => {
    expect(historyItemToInput({ url: 'chrome://settings', title: 'Settings' })).toBeNull();
    expect(historyItemToInput({ url: 'javascript:alert(1)' })).toBeNull();
    const record = historyItemToInput({ url: 'https://Example.COM/path', title: '  Hello   World ', visitCount: 3 });
    expect(record).toMatchObject({ domain: 'example.com', title: 'Hello World', visitCount: 3 });
  });

  it('normalizes domain exclusion rules and matches subdomains', () => {
    expect(normalizeDomainRule('https://*.Example.com:443/news')).toBe('example.com');
    expect(isDomainExcluded('news.example.com', ['example.com'])).toBe(true);
    expect(isDomainExcluded('notexample.com', ['example.com'])).toBe(false);
  });

  it('imports browser history, merges by URL and skips excluded domains', async () => {
    const now = Date.now();
    const items = [
      { url: 'https://example.com/a', title: 'A', lastVisitTime: now, visitCount: 2 },
      { url: 'https://sub.skip.com/b', title: 'B', lastVisitTime: now, visitCount: 4 },
      { url: 'https://example.com/a', title: 'A updated', lastVisitTime: now + 100, visitCount: 5 },
    ];
    const source: HistorySource = { search: async () => items };
    const { store, stored } = createMemoryStore({ excludedDomains: ['skip.com'] });
    const collector = createHistoryCollector(source, store);
    const summary = await collector.importBrowserHistory({ days: 7 });

    expect(summary.fetched).toBe(3);
    expect(summary.valid).toBe(2);
    expect(summary.skippedExcluded).toBe(1);
    expect(stored.size).toBe(1);
    expect(stored.get('https://example.com/a')?.title).toBe('A updated');
  });

  it('queries accurate browser visit counts when onVisited omits visitCount', async () => {
    const { store, stored } = createMemoryStore();
    const source: HistorySource = {
      search: async () => [],
      getVisits: async () => [{ visitTime: 1000 }, { visitTime: 2000 }, { visitTime: 3000 }],
    };
    const collector = createHistoryCollector(source, store);
    await collector.recordItems([{ url: 'https://example.com/repeated', title: 'Repeated' }]);
    expect(stored.get('https://example.com/repeated')?.visitCount).toBe(3);
    expect(stored.get('https://example.com/repeated')?.lastVisitTime).toBe(3000);
  });

  it('records live events unconditionally and skips excluded domains', async () => {
    const { store, stored } = createMemoryStore({ excludedDomains: ['skip.com'] });
    const collector = createHistoryCollector({ search: async () => [] }, store);
    const result = await collector.recordItems([
      { url: 'https://example.com', title: 'Example' },
      { url: 'https://news.skip.com/b', title: 'Skipped' },
    ]);
    expect(result).toEqual({ added: 1, updated: 0 });
    expect(stored.size).toBe(1);
    expect(stored.has('https://example.com')).toBe(true);
  });
});
