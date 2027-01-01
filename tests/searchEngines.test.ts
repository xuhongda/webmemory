import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseSearchResultsHtml } from '../analysis/contentParser';
import {
  getRecommendedSearchEngine,
  getSearchEngineFallbackOrder,
  getSearchEngineUrl,
} from '../utils/searchEngines';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('regional search engine defaults', () => {
  it('recommends Baidu for simplified Chinese locales', () => {
    vi.stubGlobal('navigator', { language: 'zh-CN', languages: ['zh-CN'] });
    expect(getRecommendedSearchEngine()).toBe('baidu');
  });

  it('keeps DuckDuckGo for non-mainland locales', () => {
    vi.stubGlobal('navigator', { language: 'en-US', languages: ['en-US'] });
    expect(getRecommendedSearchEngine()).toBe('duckduckgo');
  });

  it('keeps the selected engine first and rotates through regional alternatives', () => {
    vi.stubGlobal('navigator', { language: 'zh-CN', languages: ['zh-CN'] });
    expect(getSearchEngineFallbackOrder('baidu')).toEqual(['baidu', 'bing', 'duckduckgo']);
    expect(getSearchEngineFallbackOrder('duckduckgo')).toEqual(['duckduckgo', 'baidu', 'bing']);

    vi.stubGlobal('navigator', { language: 'en-US', languages: ['en-US'] });
    expect(getSearchEngineFallbackOrder('duckduckgo')).toEqual(['duckduckgo', 'bing', 'baidu']);
    expect(getSearchEngineFallbackOrder('baidu')).toEqual(['baidu', 'duckduckgo', 'bing']);
  });

  it('builds China-accessible search URLs', () => {
    vi.stubGlobal('navigator', { language: 'zh-CN', languages: ['zh-CN'] });
    expect(getSearchEngineUrl('baidu', 'AI 编程')).toContain('baidu.com/s?');
    expect(getSearchEngineUrl('baidu', 'AI 编程')).toContain(encodeURIComponent('AI 编程'));
    expect(getSearchEngineUrl('bing', 'RAG')).toContain('cn.bing.com/search');
  });

  it('parses Baidu redirect result anchors', () => {
    const html = `
      <div class="result">
        <h3>
          <a href="https://www.baidu.com/link?url=example-redirect">AI 编程实战教程</a>
        </h3>
      </div>`;
    const items = parseSearchResultsHtml(html, 'baidu');
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe('AI 编程实战教程');
    expect(items[0]?.url).toContain('baidu.com/link?url=example-redirect');
  });
});
