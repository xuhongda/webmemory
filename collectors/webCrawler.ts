import { decodeHtmlEntities, discoverFeedLinks, extractPageTitle, extractReadableText, parseFeedXml, parseSearchResultsHtml, type ParsedFeedItem } from '../analysis/contentParser';
import type { SearchEngineId } from '../types';
import { getSearchEngineUrl } from '../utils/searchEngines';
import { getDomainFromUrl } from '../utils/url';
import { assertSafePublicHttpUrl, isSafePublicHttpUrl } from '../utils/urlSafety';

const DEFAULT_TIMEOUT_MS = 12_000;
const FEED_DISCOVERY_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_BYTES = 2_500_000;

interface ConditionalFetchOptions {
  timeoutMs?: number;
  maxBytes?: number;
  accept?: string;
  etag?: string;
  lastModified?: string;
}

interface TextFetchOutcome {
  status: number;
  notModified: boolean;
  text: string;
  etag?: string;
  lastModified?: string;
}

async function requestTextResource(url: string, options: ConditionalFetchOptions = {}): Promise<TextFetchOutcome> {
  assertSafePublicHttpUrl(url);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const headers: Record<string, string> = {
    Accept: options.accept ?? 'application/rss+xml, application/atom+xml, text/xml, text/html;q=0.9, */*;q=0.5',
  };
  if (options.etag) headers['If-None-Match'] = options.etag;
  if (options.lastModified) headers['If-Modified-Since'] = options.lastModified;

  try {
    const response = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'follow',
      signal: controller.signal,
      headers,
    });
    // MV3 下 redirect:'manual' 返回 opaqueredirect 无法读取 Location，因此对最终地址做校验，
    // 中间跳转仍可能存在指向内网的探测风险（残余风险已在文档说明）。
    if (response.url && !isSafePublicHttpUrl(response.url)) {
      throw new Error('出于安全考虑，仅支持访问公网网页地址，已拦截本地或内网地址。');
    }

    const responseEtag = response.headers?.get?.('etag')?.trim().slice(0, 256) || '';
    const responseLastModified = response.headers?.get?.('last-modified')?.trim().slice(0, 128) || '';
    if (response.status === 304) {
      return {
        status: 304,
        notModified: true,
        text: '',
        ...(responseEtag || options.etag ? { etag: responseEtag || options.etag } : {}),
        ...(responseLastModified || options.lastModified ? { lastModified: responseLastModified || options.lastModified } : {}),
      };
    }
    if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());

    let text = '';
    if (!response.body || typeof response.body.getReader !== 'function') {
      text = (await response.text()).slice(0, maxBytes);
    } else {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let received = 0;
      try {
        while (received < maxBytes) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          const remaining = maxBytes - received;
          const chunk = value.byteLength > remaining ? value.subarray(0, remaining) : value;
          text += decoder.decode(chunk, { stream: true });
          received += chunk.byteLength;
        }
        text += decoder.decode();
      } finally {
        await reader.cancel().catch(() => undefined);
      }
    }
    return {
      status: response.status,
      notModified: false,
      text,
      ...(responseEtag ? { etag: responseEtag } : {}),
      ...(responseLastModified ? { lastModified: responseLastModified } : {}),
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw new Error(`请求超时（>${Math.round((options.timeoutMs ?? DEFAULT_TIMEOUT_MS) / 1000)}s）`);
    throw err instanceof Error ? err : new Error(String(err));
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchTextResource(
  url: string,
  options: { timeoutMs?: number; maxBytes?: number; accept?: string } = {},
): Promise<string> {
  const result = await requestTextResource(url, options);
  return result.text;
}

export interface FetchedFeed {
  url: string;
  title: string;
  items: ParsedFeedItem[];
}

function extractFeedTitle(xml: string): string {
  const channelMatch = xml.match(/<channel\b[^>]*>([\s\S]*?)<\/channel>/i)?.[1] ?? xml;
  const title = channelMatch.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '';
  const once = decodeHtmlEntities(title.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ''));
  const twice = once.includes('&') ? decodeHtmlEntities(once) : once;
  return twice.replace(/\s+/g, ' ').trim().slice(0, 120);
}

export async function crawlFeed(
  url: string,
  options: { timeoutMs?: number } = {},
): Promise<FetchedFeed> {
  const xml = await fetchTextResource(url, {
    accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.5',
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  });
  if (!/<(rss|feed|rdf:RDF)\b/i.test(xml) && !/<(item|entry)\b/i.test(xml)) {
    throw new Error('该地址未返回有效的 RSS/Atom XML 格式。');
  }
  const items = parseFeedXml(xml, url);
  return { url, title: extractFeedTitle(xml) || getDomainFromUrl(url), items };
}

export async function discoverAndVerifyFeeds(
  siteOrFeedUrl: string,
  options: { timeoutMs?: number } = {},
): Promise<FetchedFeed[]> {
  const timeoutMs = options.timeoutMs ?? FEED_DISCOVERY_TIMEOUT_MS;
  const cleanUrl = siteOrFeedUrl.trim();
  const origin = (() => {
    try {
      return new URL(cleanUrl).origin;
    } catch {
      return cleanUrl;
    }
  })();

  // Fast path: user pasted a direct feed URL.
  if (/\.(xml|rss|atom)(\?|$)/i.test(cleanUrl) || /\/(feed|rss|atom)\/?$/i.test(cleanUrl)) {
    try {
      return [await crawlFeed(cleanUrl, { timeoutMs })];
    } catch {
      // Fall through to HTML discovery.
    }
  }

  let candidates: string[] = [];
  try {
    const html = await fetchTextResource(cleanUrl, { timeoutMs });
    candidates = discoverFeedLinks(html, cleanUrl);
  } catch {
    // Try origin root below.
  }

  if (candidates.length === 0 && origin !== cleanUrl) {
    try {
      const html = await fetchTextResource(origin, { timeoutMs });
      candidates = discoverFeedLinks(html, origin);
    } catch {
      // Ignore and try common feed paths.
    }
  }

  if (candidates.length === 0) {
    candidates = [`${origin}/feed.xml`, `${origin}/feed`, `${origin}/rss.xml`, `${origin}/rss`, `${origin}/atom.xml`, `${origin}/index.xml`];
  }

  // 常见 RSS 路径彼此独立，并发探测；单个慢请求最多等一个超时，不再串行叠加。
  const results = await Promise.allSettled(
    candidates.slice(0, 4).map((candidate) => crawlFeed(candidate, { timeoutMs })),
  );
  return results
    .filter((result): result is PromiseFulfilledResult<FetchedFeed> => result.status === 'fulfilled')
    .map((result) => result.value)
    .slice(0, 2);
}

export interface PageSnapshot {
  title: string;
  text: string;
  notModified?: boolean;
  etag?: string;
  lastModified?: string;
}

export async function crawlPageSnapshot(
  url: string,
  options: { etag?: string; lastModified?: string } = {},
): Promise<PageSnapshot> {
  const conditional = Boolean(options.etag || options.lastModified);
  const result = await requestTextResource(url, {
    accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
    ...(options.etag ? { etag: options.etag } : {}),
    ...(options.lastModified ? { lastModified: options.lastModified } : {}),
  });
  if (result.notModified) {
    if (!conditional) throw new Error('HTTP 304 Not Modified');
    return {
      title: '',
      text: '',
      notModified: true,
      ...(result.etag ? { etag: result.etag } : {}),
      ...(result.lastModified ? { lastModified: result.lastModified } : {}),
    };
  }
  const text = extractReadableText(result.text);
  if (!text || text.length < 20) throw new Error('未能从页面提取到有效正文文本。');
  return {
    title: extractPageTitle(result.text),
    text,
    ...(result.etag ? { etag: result.etag } : {}),
    ...(result.lastModified ? { lastModified: result.lastModified } : {}),
  };
}

export interface WebSearchOutcome {
  items: ParsedFeedItem[];
  message: string;
  engine: SearchEngineId;
  blocked: boolean;
  retryable: boolean;
}

const SEARCH_BLOCKED_PATTERN = /captcha|anomaly|verify you are human|验证|安全验证|百度安全验证|网络不给力|访问异常|unusual traffic|rate limit|too many requests/i;
const SEARCH_TRANSIENT_ERROR_PATTERN = /HTTP\s+(403|408|409|425|429|500|502|503|504)|timeout|timed out|networkerror|failed to fetch|load failed|aborted/i;

export function isSearchBlockedMessage(message: string): boolean {
  return SEARCH_BLOCKED_PATTERN.test(message);
}

export function isTransientSearchError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return SEARCH_TRANSIENT_ERROR_PATTERN.test(message);
}

export async function crawlWebSearch(query: string, engine: SearchEngineId): Promise<WebSearchOutcome> {
  const trimmed = query.trim().slice(0, 120);
  if (!trimmed) {
    return {
      items: [],
      engine,
      blocked: false,
      retryable: false,
      message: '检索词为空',
    };
  }
  const url = getSearchEngineUrl(engine, trimmed);
  const html = await fetchTextResource(url, {
    timeoutMs: 14_000,
    accept: 'text/html,application/xhtml+xml;q=0.9',
  });
  const items = parseSearchResultsHtml(html, engine);
  if (items.length === 0) {
    const blocked = isSearchBlockedMessage(html);
    return {
      items: [],
      engine,
      blocked,
      retryable: true,
      message: blocked
        ? '搜索引擎返回了人机验证/反爬拦截，未获取到结果（不影响 RSS 推荐）'
        : '未解析到搜索结果（页面结构可能已变更、查询无结果或被限制访问）',
    };
  }
  return {
    items,
    engine,
    blocked: false,
    retryable: false,
    message: `获取到 ${items.length} 条公开搜索结果`,
  };
}
