import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebMemoryDatabase } from '../database/db';
import { DiscoveryService } from '../services/discoveryService';

let seq = 0;
const dbs: WebMemoryDatabase[] = [];

function bingHtml() {
  return `
    <ol id="b_results">
      <li class="b_algo">
        <h2><a href="https://example.com/vector-database">向量数据库选型与检索实践</a></h2>
        <p>本文介绍向量检索、召回率、索引构建以及本地知识库中的实际落地经验。</p>
      </li>
    </ol>`;
}

beforeEach(() => {
  vi.stubGlobal('navigator', { language: 'zh-CN', languages: ['zh-CN'] });
  vi.stubGlobal('chrome', {
    permissions: { contains: async () => true },
  });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('baidu.com')) {
      return new Response('<html><body>百度安全验证，请完成人机验证</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    return new Response(bingHtml(), {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(dbs.splice(0).map((db) => db.delete()));
});

describe('search engine fallback', () => {
  it('switches to the next source when the preferred engine returns an anti-bot page', async () => {
    const db = new WebMemoryDatabase(`SearchFallback_${Date.now()}_${seq++}`);
    dbs.push(db);
    const service = new DiscoveryService(db);

    const result = await service.runConfirmedSearch(['向量数据库'], 'baidu');

    expect(result.saved).toBe(1);
    expect(result.messages[0]).toContain('百度');
    expect(result.messages[0]).toContain('必应');
    expect(result.messages[0]).toContain('自动切换');

    const urls = vi.mocked(fetch).mock.calls.map(([input]) => String(input));
    expect(urls[0]).toContain('baidu.com');
    expect(urls[1]).toContain('cn.bing.com');

    const recommendations = await db.recommendations.toArray();
    expect(recommendations).toHaveLength(1);
    expect(recommendations[0]?.sourceTitle).toContain('必应');
    expect(recommendations[0]?.url).toBe('https://example.com/vector-database');
  });
});
