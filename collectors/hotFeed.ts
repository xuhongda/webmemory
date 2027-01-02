import type { HotPlatformId } from '../types';
import { fetchTextResource } from './webCrawler';

/**
 * 热榜取数：只碰「点进去有东西可读」的平台，且只取公开入口。
 * 全部是非官方公开入口，因此每一级都可能失效——逐级降级、失败抛错由调用方静默处理，
 * 绝不允许热榜故障影响信息流主体。
 *
 * 五家平台拿到的颗粒度不一样，卡片文案必须如实区分：
 * - 知乎、微博：榜单话题，点开是问答／话题页；
 * - B站：热门作品，带封面与作者，点开就是视频；
 * - 小红书：发现页首屏的笔记，带封面，点开是笔记本身；
 * - 抖音：只有「话题词」，作品接口要签名（实测返回空体），所以点开是站内搜索。
 */
export interface RawHotItem {
  platform: HotPlatformId;
  externalId: string;
  url: string;
  title: string;
  rank: number;
  /** 条目自带封面；拿不到就留空，卡片按无图渲染。 */
  coverUrl?: string;
  /** 平台给的极短摘要，只做辅助，绝不编造正文。 */
  summary?: string;
  /** 作者／UP主／博主昵称，用于卡片副标题。 */
  author?: string;
}

export interface HotFetchOptions {
  limit?: number;
  timeoutMs?: number;
}

const DEFAULT_LIMIT = 50;
const DEFAULT_TIMEOUT_MS = 8_000;

/**
 * 知乎：`www.zhihu.com` 那套接口会 401／403，`api.zhihu.com` 同名接口仍然公开可读（实测 200／30 条），
 * 所以只换主机名，不换数据结构。
 */
const ZHIHU_API = 'https://api.zhihu.com/topstory/hot-lists/total?limit=50';
const ZHIHU_PAGE = 'https://www.zhihu.com/hot';
/**
 * 微博：`ajax/side/hotSearch` 在无登录态时会被风控（实测 403 `{"error":"Forbidden"}` 与间歇性 200），
 * `s.weibo.com/top/summary` 会跳到「Sina Visitor System」访客验证页。两条通道都保留，
 * 失败交给 `hotSourceService` 的冷却逻辑处理；其余四家（知乎／B站／小红书／抖音）不受影响。
 */
const WEIBO_API = 'https://weibo.com/ajax/side/hotSearch';
const WEIBO_PAGE = 'https://s.weibo.com/top/summary';
/** 抖音公开话题榜：无需签名、无 Cookie，字段只有 word / hot_value / label。 */
const DOUYIN_API = 'https://www.iesdouyin.com/web/api/v2/hotsearch/billboard/word/';
/** B站热门：公开 JSON，作品级（标题／封面／UP主），不带 Cookie 也能读。 */
const BILIBILI_POPULAR_API = 'https://api.bilibili.com/x/web-interface/popular?ps=20&pn=1';
const BILIBILI_RANKING_API = 'https://api.bilibili.com/x/web-interface/ranking/index?day=3';
/** 小红书发现页：首屏笔记走 SSR，`__INITIAL_STATE__.feed.feeds` 里带标题与封面。 */
const XIAOHONGSHU_PAGE = 'https://www.xiaohongshu.com/explore';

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

/** 从小红书状态脚本里 `new Set(`/`new Map(` 的括号处往后找到配对的右括号，跳过字符串里的括号。 */
function findClosingParen(text: string, openIndex: number): number {
  let depth = 0;
  let quote = '';
  for (let i = openIndex; i < text.length; i += 1) {
    const char = text[i]!;
    if (quote) {
      if (char === '\\') i += 1;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '(') depth += 1;
    else if (char === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * 小红书把 JS 字面量直接写进 `__INITIAL_STATE__`（`undefined`、`:!1`、`new Set([])`），
 * 原样喂给 JSON.parse 会当场报错，这里换成等价的 JSON 文本再解析。
 */
export function relaxJsLiteralToJson(raw: string): string {
  let text = raw
    .replace(/\bundefined\b/g, 'null')
    .replace(/\bvoid 0\b/g, 'null')
    .replace(/\bNaN\b/g, 'null')
    .replace(/:!0(?=[,}\]])/g, ':true')
    .replace(/:!1(?=[,}\]])/g, ':false');
  for (let guard = 0; guard < 500; guard += 1) {
    const setIndex = text.indexOf('new Set(');
    const mapIndex = text.indexOf('new Map(');
    const isMap = mapIndex >= 0 && (setIndex < 0 || mapIndex < setIndex);
    const index = isMap ? mapIndex : setIndex;
    if (index < 0) break;
    const close = findClosingParen(text, index + 7);
    if (close < 0) break;
    const inner = text.slice(index + 8, close).trim();
    // Set 的内容本身就是数组，直接留数组；Map 只占位成空对象（热点解析用不到）。
    const replacement = isMap ? '{}' : inner.startsWith('[') ? inner : '[]';
    text = `${text.slice(0, index)}${replacement}${text.slice(close + 1)}`;
  }
  return text;
}

function hashKey(seed: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** 图片地址统一升到 https：榜单常给 //host/x.jpg 或 http://，卡片里混合协议会被浏览器拦。 */
function toHttpsImage(raw: unknown): string {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (value.startsWith('//')) return `https:${value}`;
  if (value.startsWith('http://')) return `https://${value.slice(7)}`;
  return value.startsWith('https://') ? value : '';
}

function clipSummary(raw: unknown, max = 120): string {
  const text = String(raw ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

interface ZhihuHotRow {
  target?: {
    /** 数字型 id 超过 2^53，JSON 解析会丢精度，所以优先从 url 里抠字符串。 */
    id?: number | string;
    url?: string;
    title?: string;
    excerpt?: string;
    children?: Array<{ thumbnail?: string }>;
  };
}

/** 知乎热榜：只取问答标题、摘录与问答配图，热度数值一律不落地。 */
export function parseZhihuHot(text: string, limit = DEFAULT_LIMIT): RawHotItem[] {
  const parsed = safeJson<{ data?: ZhihuHotRow[] }>(text);
  const rows = parsed?.data;
  if (!Array.isArray(rows)) throw new Error('知乎热榜返回格式异常');
  const items: RawHotItem[] = [];
  for (const row of rows) {
    const target = row?.target;
    if (!target) continue;
    // 真实 id 是 19 位，直接读数字会被 JSON 截断；url 里的那一串才是准的。
    const id = /questions\/(\d+)/.exec(String(target.url ?? ''))?.[1] ?? String(target.id ?? '').trim();
    const title = cleanTitle(String(target.title ?? ''));
    if (!id || !title) continue;
    const coverUrl = toHttpsImage(target.children?.[0]?.thumbnail);
    const summary = clipSummary(target.excerpt);
    items.push({
      platform: 'zhihu',
      externalId: `zhihu:q${id}`,
      url: `https://www.zhihu.com/question/${id}`,
      title,
      rank: items.length + 1,
      ...(coverUrl ? { coverUrl } : {}),
      ...(summary ? { summary } : {}),
    });
    if (items.length >= limit) break;
  }
  if (items.length === 0) throw new Error('知乎热榜为空');
  return items;
}

async function fetchZhihuFromApi(limit: number, timeoutMs: number): Promise<RawHotItem[]> {
  const text = await fetchTextResource(ZHIHU_API, {
    timeoutMs,
    accept: 'application/json, text/plain;q=0.9, */*;q=0.5',
    maxBytes: 400_000,
  });
  return parseZhihuHot(text, limit);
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
  // 无登录态时榜单页会整页换成访客验证，早点报出真因，省得去猜正则。
  if (html.includes('Sina Visitor System')) throw new Error('微博榜单页要求访客验证');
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

interface BilibiliVideoRow {
  bvid?: string;
  title?: string;
  pic?: string;
  desc?: string;
  description?: string;
  owner?: { name?: string };
  author?: string;
}

/**
 * B站热门／排行榜：作品级，带封面、UP主与简介。
 * 两种入口的结构只差一层：popular 是 `data.list[]`，ranking/index 是 `data[]`（直接是数组）。
 */
export function parseBilibiliList(text: string, limit = DEFAULT_LIMIT): RawHotItem[] {
  const parsed = safeJson<{ code?: number; data?: BilibiliVideoRow[] | { list?: BilibiliVideoRow[] } }>(text);
  if (typeof parsed?.code === 'number' && parsed.code !== 0) throw new Error(`B站返回 code=${parsed.code}`);
  const data = parsed?.data;
  const rows = Array.isArray(data) ? data : Array.isArray(data?.list) ? data.list : [];
  const items: RawHotItem[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row) continue;
    const bvid = String(row.bvid ?? '').trim();
    const title = cleanTitle(String(row.title ?? ''));
    if (!bvid || !title || seen.has(bvid)) continue;
    seen.add(bvid);
    const coverUrl = toHttpsImage(row.pic);
    const summary = clipSummary(row.desc ?? row.description);
    const author = cleanTitle(String(row.owner?.name ?? row.author ?? ''));
    items.push({
      platform: 'bilibili',
      externalId: `bilibili:${bvid}`,
      url: `https://www.bilibili.com/video/${bvid}`,
      title,
      rank: items.length + 1,
      ...(coverUrl ? { coverUrl } : {}),
      ...(summary ? { summary } : {}),
      ...(author ? { author } : {}),
    });
    if (items.length >= limit) break;
  }
  if (items.length === 0) throw new Error('B站热门为空');
  return items;
}

async function fetchBilibiliFromApi(limit: number, timeoutMs: number): Promise<RawHotItem[]> {
  const text = await fetchTextResource(BILIBILI_POPULAR_API, {
    timeoutMs,
    accept: 'application/json, text/plain;q=0.9, */*;q=0.5',
    maxBytes: 400_000,
  });
  return parseBilibiliList(text, limit);
}

async function fetchBilibiliFromRanking(limit: number, timeoutMs: number): Promise<RawHotItem[]> {
  const text = await fetchTextResource(BILIBILI_RANKING_API, {
    timeoutMs,
    accept: 'application/json, text/plain;q=0.9, */*;q=0.5',
    maxBytes: 400_000,
  });
  return parseBilibiliList(text, limit);
}

interface XiaohongshuFeedItem {
  id?: string;
  xsecToken?: string;
  noteCard?: {
    displayTitle?: string;
    cover?: { urlDefault?: string };
    user?: { nickname?: string };
  };
}

/**
 * 小红书标题里混着 `[捂脸R]` 这类表情占位和结尾话题标签，直接当标题展示会很脏，先清一遍。
 */
export function cleanXiaohongshuTitle(raw: string): string {
  return cleanTitle(
    raw
      .replace(/\[[^[\]]{1,8}\]/g, ' ')
      .replace(/#[^\s#]+/g, ' '),
  ).slice(0, 120);
}

/**
 * 小红书发现页首屏：SSR 的 `__INITIAL_STATE__` 里带笔记标题与封面。
 * 站点把 `undefined`、`:!1`、`new Set([])` 这类 JS 字面量直接写进状态脚本，
 * 先用 `relaxJsLiteralToJson` 换成合法 JSON 再解析；只取首屏，不翻页。
 */
export function parseXiaohongshuState(html: string, limit = DEFAULT_LIMIT): RawHotItem[] {
  const match = /window\.__INITIAL_STATE__=(\{[\s\S]*?\})<\/script>/.exec(html);
  if (!match) throw new Error('小红书发现页没有内联状态');
  const state = safeJson<{ feed?: { feeds?: XiaohongshuFeedItem[] } }>(relaxJsLiteralToJson(match[1]!));
  if (!state) throw new Error('小红书发现页状态脚本无法解析');
  const feeds = state.feed?.feeds;
  if (!Array.isArray(feeds)) throw new Error('小红书发现页返回格式异常');
  const items: RawHotItem[] = [];
  const seen = new Set<string>();
  for (const feed of feeds) {
    if (!feed) continue;
    const id = String(feed.id ?? '').trim();
    const title = cleanXiaohongshuTitle(String(feed.noteCard?.displayTitle ?? ''));
    if (!id || !title || seen.has(id)) continue;
    seen.add(id);
    const token = String(feed.xsecToken ?? '').trim();
    const coverUrl = toHttpsImage(feed.noteCard?.cover?.urlDefault);
    const author = cleanTitle(String(feed.noteCard?.user?.nickname ?? ''));
    items.push({
      platform: 'xiaohongshu',
      externalId: `xiaohongshu:${id}`,
      // 站点现在要求带 xsec_token 才能直接打开笔记，缺 token 时退回不带参数的详情页。
      url: token
        ? `https://www.xiaohongshu.com/explore/${id}?xsec_token=${encodeURIComponent(token)}&xsec_source=pc_feed`
        : `https://www.xiaohongshu.com/explore/${id}`,
      title,
      rank: items.length + 1,
      ...(coverUrl ? { coverUrl } : {}),
      ...(author ? { author } : {}),
    });
    if (items.length >= limit) break;
  }
  if (items.length === 0) throw new Error('小红书发现页解析为空');
  return items;
}

async function fetchXiaohongshuFromPage(limit: number, timeoutMs: number): Promise<RawHotItem[]> {
  const html = await fetchTextResource(XIAOHONGSHU_PAGE, {
    timeoutMs,
    accept: 'text/html',
    maxBytes: 1_200_000,
  });
  return parseXiaohongshuState(html, limit);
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
 * 逐级降级：公开接口 → 备用入口（榜单页／旧版接口）→ 抛错（由调用方停用该平台 24 小时）。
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
      return await fetchZhihuFromPage(limit, timeoutMs);
    }
  }
  if (platform === 'bilibili') {
    try {
      return await fetchBilibiliFromApi(limit, timeoutMs);
    } catch {
      return await fetchBilibiliFromRanking(limit, timeoutMs);
    }
  }
  if (platform === 'xiaohongshu') return fetchXiaohongshuFromPage(limit, timeoutMs);
  try {
    return await fetchWeiboFromApi(limit, timeoutMs);
  } catch {
    return await fetchWeiboFromPage(limit, timeoutMs);
  }
}

export const HOT_PLATFORM_LABELS: Record<HotPlatformId, string> = {
  zhihu: '知乎',
  weibo: '微博',
  douyin: '抖音',
  bilibili: 'B站',
  xiaohongshu: '小红书',
};
