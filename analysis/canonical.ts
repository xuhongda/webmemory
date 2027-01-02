const TRACKING_PARAM_NAMES = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'twclid',
  'mc_cid',
  'mc_eid',
  '_ga',
  '_gl',
  '_gid',
  'spm',
  'scm',
  'igshid',
  'mibextid',
  'share_token',
  'share_source',
  'share_medium',
  'wxfrom',
  'wfr',
]);

interface SearchEngineRule {
  hostPattern: RegExp;
  paramNames: string[];
  pathPattern?: RegExp;
  /** 关键词写在路径段里的搜索（如抖音 /search/关键词），捕获组 1 就是关键词。 */
  pathQueryPattern?: RegExp;
}

const SEARCH_ENGINES: SearchEngineRule[] = [
  { hostPattern: /(^|\.)google\.[a-z.]+$/i, paramNames: ['q'], pathPattern: /^\/(search|webhp)?\/?$/i },
  { hostPattern: /(^|\.)bing\.com$/i, paramNames: ['q'], pathPattern: /^\/search/i },
  { hostPattern: /(^|\.)baidu\.com$/i, paramNames: ['wd', 'word'], pathPattern: /^\/s(\?|$)|^\// },
  { hostPattern: /(^|\.)duckduckgo\.com$/i, paramNames: ['q'] },
  { hostPattern: /(^|\.)sogou\.com$/i, paramNames: ['query', 'keyword'], pathPattern: /^\/(web|sogou)/i },
  { hostPattern: /(^|\.)so\.com$/i, paramNames: ['q'], pathPattern: /^\/s/i },
  { hostPattern: /(^|\.)search\.yahoo\.[a-z.]+$/i, paramNames: ['p'] },
  { hostPattern: /(^|\.)yandex\.[a-z.]+$/i, paramNames: ['text'], pathPattern: /^\/search/i },
  { hostPattern: /(^|\.)brave\.com$/i, paramNames: ['q'], pathPattern: /^\/search/i },
  // —— 站内搜索：用户越来越习惯在平台里直接搜，这类 URL 是「他在找什么」最直接的一句话。
  // 只认搜索页，平台首页与内容页都不在这里（内容页由 exposureService 另行处理）。
  {
    hostPattern: /(^|\.)(douyin|iesdouyin)\.com$/i,
    paramNames: [],
    pathPattern: /^\/search(\/|$)/i,
    pathQueryPattern: /^\/search\/([^/?#]+)/i,
  },
  { hostPattern: /(^|\.)xiaohongshu\.com$/i, paramNames: ['keyword'], pathPattern: /^\/search(_result)?(\/|$)/i },
  { hostPattern: /(^|\.)bilibili\.com$/i, paramNames: ['keyword'], pathPattern: /^\/(all|search)(\/|$)/i },
  { hostPattern: /(^|\.)zhihu\.com$/i, paramNames: ['q'], pathPattern: /^\/search(\/|$)/i },
  { hostPattern: /(^|\.)weibo\.(com|cn)$/i, paramNames: ['q'], pathPattern: /^\/(weibo|search)(\/|$)/i },
];

function isTrackingParam(key: string): boolean {
  const lower = key.toLowerCase();
  return lower.startsWith('utm_') || TRACKING_PARAM_NAMES.has(lower);
}

function cleanParams(params: URLSearchParams): URLSearchParams {
  const entries = Array.from(params.entries())
    .filter(([key]) => !isTrackingParam(key))
    .sort(([a], [b]) => a.localeCompare(b) || 0);
  const result = new URLSearchParams();
  for (const [key, value] of entries) result.append(key, value);
  return result;
}

export function canonicalizeUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return rawUrl;
    parsed.hostname = parsed.hostname.toLowerCase();
    const rawHash = parsed.hash.slice(1);
    const isSpaRoute = rawHash.startsWith('/');
    parsed.hash = '';
    parsed.search = cleanParams(parsed.searchParams).toString();
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/') && !isSpaRoute) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    if (isSpaRoute) {
      const qIndex = rawHash.indexOf('?');
      if (qIndex === -1) {
        parsed.hash = `#${rawHash}`;
      } else {
        const routePath = rawHash.slice(0, qIndex);
        const hashQuery = cleanParams(new URLSearchParams(rawHash.slice(qIndex + 1))).toString();
        parsed.hash = hashQuery ? `#${routePath}?${hashQuery}` : `#${routePath}`;
      }
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

function normalizeQueryText(raw: string | null | undefined, minLength = 2): string | null {
  const value = raw?.replace(/\s+/g, ' ').trim();
  if (!value || value.length < minLength || value.length > 200) return null;
  return value;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function extractSearchQuery(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const engine = SEARCH_ENGINES.find(
      (item) =>
        item.hostPattern.test(parsed.hostname) &&
        (!item.pathPattern || item.pathPattern.test(parsed.pathname)),
    );
    if (!engine) return null;
    for (const param of engine.paramNames) {
      const value = normalizeQueryText(parsed.searchParams.get(param));
      if (value) return value;
    }
    // 路径段里的关键词：抖音这类平台把查询直接编进 path，参数里什么都没有。
    // 路径段允许单字：中文里「猫」「猫粮」都是真查询，抖音上单字搜索很常见。
    if (engine.pathQueryPattern) {
      const captured = engine.pathQueryPattern.exec(parsed.pathname)?.[1];
      const value = normalizeQueryText(captured ? safeDecode(captured) : null, 1);
      if (value) return value;
    }
    return null;
  } catch {
    return null;
  }
}

export function isSearchEngineUrl(rawUrl: string): boolean {
  return extractSearchQuery(rawUrl) !== null;
}
