import type { SearchEngineId } from '../types';

const SEARCH_ENGINE_LABELS: Record<SearchEngineId, string> = {
  baidu: '百度',
  bing: '必应',
  duckduckgo: 'DuckDuckGo',
};

export function isMainlandChineseLocale(): boolean {
  if (typeof navigator === 'undefined') return false;
  const languages = Array.isArray(navigator.languages) && navigator.languages.length
    ? navigator.languages
    : [navigator.language];
  return languages.some((language) => {
    const normalized = String(language || '').toLowerCase();
    return normalized === 'zh-cn' || normalized.startsWith('zh-hans');
  });
}

export function getRecommendedSearchEngine(): SearchEngineId {
  return isMainlandChineseLocale() ? 'baidu' : 'duckduckgo';
}

export function getSearchEngineFallbackOrder(preferred?: SearchEngineId): SearchEngineId[] {
  const primary = preferred ?? getRecommendedSearchEngine();
  const regionalOrder: SearchEngineId[] = isMainlandChineseLocale()
    ? ['baidu', 'bing', 'duckduckgo']
    : ['duckduckgo', 'bing', 'baidu'];
  return [primary, ...regionalOrder.filter((engine) => engine !== primary)];
}

export function getSearchEngineLabel(engine: SearchEngineId): string {
  return SEARCH_ENGINE_LABELS[engine] ?? SEARCH_ENGINE_LABELS.duckduckgo;
}

export function getSearchEngineUrl(engine: SearchEngineId, query: string): string {
  const encoded = encodeURIComponent(query);
  switch (engine) {
    case 'baidu':
      return `https://www.baidu.com/s?wd=${encoded}&ie=utf-8&rn=12`;
    case 'bing':
      return `https://cn.bing.com/search?q=${encoded}&ensearch=0`;
    case 'duckduckgo':
    default:
      return `https://html.duckduckgo.com/html/?q=${encoded}`;
  }
}
