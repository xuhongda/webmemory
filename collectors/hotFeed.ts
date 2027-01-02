import type { HotPlatformId } from '../types';
import { fetchTextResource } from './webCrawler';

/**
 * 热榜取数：只碰「点进去有东西可读」的平台，且只取公开榜单。
 * 全部是非官方公开接口，因此每一级都可能失效——三级降级、失败抛错由调用方静默处理，
 * 绝不允许热榜故障影响信息流主体。
 *
 * 抖音是特例：它的公开榜只有「话题词」，没有作品级内容（作品接口要签名，实测返回空体），
 * 所以抖音条目点开是站内搜索，卡片不能假装成一篇可读内容。
 */
export interface RawHotItem {
  platform: HotPlatformId;
  externalId: string;
  url: string;
  title: string;
  rank: number;
}

export interface HotFetchOptions {
  limit?: number;
  timeoutMs?: number;
}

const DEFAULT_LIMIT = 50;
const DEFAULT_TIMEOUT_MS = 8_000;

const ZHIHU_API = 'https://www.zhihu.com/api/v3/feed/topstory/hot-lists/total?limit=50';
const ZHIHU_PAGE = 'https://www.zhihu.com/hot';
const WEIBO_API = 'https://weibo.com/ajax/side/hotSearch';
const WEIBO_PAGE = 'https://s.weibo.com/top/summary';
/** 抖音公开话题榜：无需签名、无 Cookie，字段只有 word / hot_value / label。 */
const DOUYIN_API = 'https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/';

function cleanTitle(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[#\s]+|[#\s]+$/g, '')
    .trim()
    .slice(0, 120);
}

function safeJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function hashKey(seed: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

async function fetchZhihuFromApi(limit: number, timeoutMs: number): Promise<RawHotItem[]> {
  const text = await fetchTextResource(ZHIHU_API, {
    timeoutMs,
    accept: 'application/json, text/plain;q=0.9, */*;q=0.5',
    maxBytes: 400_000,
  });
  const parsed = safeJson<{ data?: Array<{ target?: Record<string, unknown> }> }>(text);
  const rows = parsed?.data;
  if (!Array.isArray(rows)) throw new Error('知乎热榜返回格式异常');
  const items: RawHotItem[] = [];
  for (const row of rows) {
    const target = row?.target;
    if (!target) continue;
    const id = String(target['id'] ?? '').trim();
    const title = cleanTitle(String(target['title'] ?? ''));
    if (!id || !title) continue;
    items.push({
      platform: 'zhihu',
      externalId: `zhihu:q${id}`,
      url: `https://www.zhihu.com/question/${id}`,
      title,
      rank: items.length + 1,
    });
    if (items.length >= limit) break;
  }
  if (items.length === 0) throw new Error('知乎热榜为空');
  return items;
}

async function fetchZhihuFromPage(limit: number, timeoutMs: number): Promise<RawHotItem[]> {
  const html = await fetchTextResource(ZHIHU_PAGE, { timeoutMs, accept: 'text/html', maxBytes: 900_000 });
  const items: RawHotItem[] = [];
  const seen = new Set<string>();
  // 榜单页把问题链接与标题放在同一个 <a> 里，正则抓足够稳，不引入 HTML 解析依赖。
  const pattern = /<a[^>]+href="[^"]*?(?:zhihu\.com)?\/question\/(\d+)"[^>]*>([\s\S]{0,300}?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    const id = match[1]!;
    const title = cleanTitle(match[2]!);
    if (!title || title.length < 4 || seen.has(id)) continue;
    seen.add(id);
    items.push({
      platform: 'zhihu',
      externalId: `zhihu:q${id}`,
      url: `https://www.zhihu.com/question/${id}`,
      title,
      rank: items.length + 1,
    });
    if (items.length >= limit) break;
  }
  if (items.length === 0) throw new Error('知乎榜单页解析为空');
  return items;
}

interface WeiboHotRow {
  word?: string;
  note?: string;
  word_scheme?: string;
  is_ad?: number;
  rank?: number;
}

async function fetchWeiboFromApi(limit: number, timeoutMs: number): Promise<RawHotItem[]> {
  const text = await fetchTextResource(WEIBO_API, {
    timeoutMs,
    accept: 'application/json, text/plain;q=0.9, */*;q=0.5',
    maxBytes: 400_000,
  });
  const parsed = safeJson<{ data?: { realtime?: WeiboHotRow[] } }>(text);
  const rows = parsed?.data?.realtime;
  if (!Array.isArray(rows)) throw new Error('微博热搜返回格式异常');
  const items: RawHotItem[] = [];
  for (const row of rows) {
    if (!row || row.is_ad) continue;
    const title = cleanTitle(String(row.word ?? ''));
    if (!title || title.length < 2) continue;
    items.push({
      platform: 'weibo',
      externalId: `weibo:${hashKey(title)}`,
      url: `https://s.weibo.com/weibo?q=${encodeURIComponent(`#${title}#`)}`,
      title,
      rank: items.length + 1,
    });
    if (items.length >= limit) break;
  }
  if (items.length === 0) throw new Error('微博热搜为空');
  return items;
}

async function fetchWeiboFromPage(limit: number, timeoutMs: number): Promise<RawHotItem[]> {
  const html = await fetchTextResource(WEIBO_PAGE, { timeoutMs, accept: 'text/html', maxBytes: 900_000 });
  const items: RawHotItem[] = [];
  const seen = new Set<string>();
  const pattern = /<td class="td-02">\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]{0,120}?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html)) !== null) {
    const href = match[1]!;
    const title = cleanTitle(match[2]!);
    if (!title || seen.has(title)) continue;
    seen.add(title);
    items.push({
      platform: 'weibo',
      externalId: `weibo:${hashKey(title)}`,
      url: href.startsWith('http') ? href : `https://s.weibo.com${href.startsWith('/') ? '' : '/'}${href}`,
      title,
      rank: items.length + 1,
    });
    if (items.length >= limit) break;
  }
  if (items.length === 0) throw new Error('微博榜单页解析为空');
  return items;
}

interface DouyinWordRow {
  word?: string;
  hot_value?: number;
  label?: number;
}

/**
 * 抖音话题榜。只有「话题词」，没有作品、封面与正文，所以链接指向站内搜索：
 * 点开是让用户自己挑，而不是直接给他那一篇——这一点不能对用户隐瞒。
 */
async function fetchDouyinFromApi(limit: number, timeoutMs: number): Promise<RawHotItem[]> {
  const text = await fetchTextResource(DOUYIN_API, {
    timeoutMs,
    accept: 'application/json, text/plain;q=0.9, */*;q=0.5',
    maxBytes: 400_000,
  });
  const parsed = safeJson<{ word_list?: DouyinWordRow[] }>(text);
  const rows = parsed?.word_list;
  if (!Array.isArray(rows)) throw new Error('抖音话题榜返回格式异常');
  const items: RawHotItem[] = [];
  for (const row of rows) {
    if (!row) continue;
    const title = cleanTitle(String(row.word ?? ''));
    if (!title || title.length < 2) continue;
    items.push({
      platform: 'douyin',
      externalId: `douyin:${hashKey(title)}`,
      url: `https://www.douyin.com/search/${encodeURIComponent(title)}`,
      title,
      rank: items.length + 1,
    });
    if (items.length >= limit) break;
  }
  if (items.length === 0) throw new Error('抖音话题榜为空');
  return items;
}

/**
 * 三级降级：公开接口 → 榜单页 HTML → 抛错（由调用方停用该平台 24 小时）。
 * 不携带 Cookie，不处理签名，不抓正文。
 */
export async function fetchHotList(
  platform: HotPlatformId,
  options: HotFetchOptions = {},
): Promise<RawHotItem[]> {
  const limit = Math.max(1, options.limit ?? DEFAULT_LIMIT);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // 抖音没有可解析的榜单页（站点是 JS 壳），所以只有一级；失败就交给调用方停用。
  if (platform === 'douyin') return fetchDouyinFromApi(limit, timeoutMs);
  if (platform === 'zhihu') {
    try {
      return await fetchZhihuFromApi(limit, timeoutMs);
    } catch {
      return fetchZhihuFromPage(limit, timeoutMs);
    }
  }
  try {
    return await fetchWeiboFromApi(limit, timeoutMs);
  } catch {
    return fetchWeiboFromPage(limit, timeoutMs);
  }
}

export const HOT_PLATFORM_LABELS: Record<HotPlatformId, string> = {
  zhihu: '知乎',
  weibo: '微博',
  douyin: '抖音',
};
