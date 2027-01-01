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

const SEARCH_ENGINES: Array<{ hostPattern: RegExp; paramNames: string[]; pathPattern?: RegExp }> = [
  { hostPattern: /(^|\.)google\.[a-z.]+$/i, paramNames: ['q'], pathPattern: /^\/(search|webhp)?\/?$/i },
  { hostPattern: /(^|\.)bing\.com$/i, paramNames: ['q'], pathPattern: /^\/search/i },
  { hostPattern: /(^|\.)baidu\.com$/i, paramNames: ['wd', 'word'], pathPattern: /^\/s(\?|$)|^\// },
  { hostPattern: /(^|\.)duckduckgo\.com$/i, paramNames: ['q'] },
  { hostPattern: /(^|\.)sogou\.com$/i, paramNames: ['query', 'keyword'], pathPattern: /^\/(web|sogou)/i },
  { hostPattern: /(^|\.)so\.com$/i, paramNames: ['q'], pathPattern: /^\/s/i },
  { hostPattern: /(^|\.)search\.yahoo\.[a-z.]+$/i, paramNames: ['p'] },
  { hostPattern: /(^|\.)yandex\.[a-z.]+$/i, paramNames: ['text'], pathPattern: /^\/search/i },
  { hostPattern: /(^|\.)brave\.com$/i, paramNames: ['q'], pathPattern: /^\/search/i },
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
      const value = parsed.searchParams.get(param)?.replace(/\s+/g, ' ').trim();
      if (value && value.length >= 2 && value.length <= 200) return value;
    }
    return null;
  } catch {
    return null;
  }
}

export function isSearchEngineUrl(rawUrl: string): boolean {
  return extractSearchQuery(rawUrl) !== null;
}
