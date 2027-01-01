import { canonicalizeUrl } from './canonical';
import { isSafePublicHttpUrl } from '../utils/urlSafety';

export interface ParsedFeedItem {
  title: string;
  url: string;
  summary: string;
  publishedAt: number;
  /** 条目自带的封面图（enclosure / media:content / 正文首图），取不到时为空。 */
  imageUrl?: string;
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', nbsp2: ' ',
  ndash: '–', mdash: '—', hellip: '…', middot: '·', bull: '•', laquo: '«', raquo: '»',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', sbquo: '‚', bdquo: '„',
  copy: '©', reg: '®', trade: '™', deg: '°', plusmn: '±', times: '×', divide: '÷',
  sect: '§', para: '¶', micro: 'µ', cent: '¢', pound: '£', yen: '¥', euro: '€',
  iexcl: '¡', iquest: '¿', sup1: '¹', sup2: '²', sup3: '³', frac14: '¼', frac12: '½', frac34: '¾',
  agrave: 'à', aacute: 'á', acirc: 'â', auml: 'ä', egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë',
  igrave: 'ì', iacute: 'í', ograve: 'ò', oacute: 'ó', ocirc: 'ô', ouml: 'ö', ugrave: 'ù', uacute: 'ú', uuml: 'ü', ntilde: 'ñ',
};

function safeFromCodePoint(code: number, match: string): string {
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return match;
  return String.fromCodePoint(code);
}

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]{1,15});/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      return safeFromCodePoint(parseInt(entity.slice(2), 16), match);
    }
    if (entity.startsWith('#')) {
      return safeFromCodePoint(parseInt(entity.slice(1), 10), match);
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function stripCdata(input: string): string {
  return input.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

function stripTags(input: string): string {
  const raw = stripCdata(input);
  // 先去除真实 HTML 标签与脚本样式块，再做多轮实体解码（最多 2 轮，兼容双重转义的 RSS 内容）。
  const noScript = raw
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  const once = decodeHtmlEntities(noScript);
  const twice = once.includes('&') ? decodeHtmlEntities(once) : once;
  return twice
    .replace(/[\u00a0\u3000]+/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getTagValue(block: string, tagNames: string[]): string {
  for (const tag of tagNames) {
    const escaped = tag.replace(':', '\\:');
    const regex = new RegExp(`<${escaped}\\b[^>]*>([\\s\\S]*?)</${escaped}>`, 'i');
    const match = block.match(regex);
    if (match?.[1]) return match[1];
  }
  return '';
}

function extractAtomLink(block: string): string {
  const linkTags = block.match(/<link\b[^>]*>/gi) ?? [];
  let fallback = '';
  for (const tag of linkTags) {
    const href = tag.match(/\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!href) continue;
    const url = href[2] ?? href[3] ?? href[4] ?? '';
    const relMatch = tag.match(/\brel\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rel = (relMatch?.[2] ?? relMatch?.[3] ?? relMatch?.[4] ?? 'alternate').toLowerCase();
    if (rel === 'alternate') return url;
    if (!fallback) fallback = url;
  }
  return fallback;
}

const IMAGE_TAG_PATTERN = /<(?:enclosure|media:content|media:thumbnail|itunes:image|image)\b[^>]*>/gi;
const LINK_TAG_PATTERN = /<link\b[^>]*>/gi;
const ATTR_URL = `("([^"]*)"|'([^']*)'|([^\\s>]+))`;

function pickAttr(tag: string, names: string[]): string {
  for (const name of names) {
    const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*${ATTR_URL}`, 'i'));
    const value = match?.[2] ?? match?.[3] ?? match?.[4];
    if (value) return value.trim();
  }
  return '';
}

function pickTagUrl(tag: string): string {
  return pickAttr(tag, ['url', 'href']);
}

function isNonImageTag(tag: string): boolean {
  const type = pickAttr(tag, ['type']).toLowerCase();
  if (type && !type.startsWith('image/')) return true;
  const medium = pickAttr(tag, ['medium']).toLowerCase();
  return Boolean(medium) && medium !== 'image';
}

/** Atom 用 <link rel="enclosure" type="image/jpeg" href="..."> 声明配图。 */
function pickLinkEnclosure(tag: string): string {
  const rel = pickAttr(tag, ['rel']).toLowerCase();
  if (rel !== 'enclosure') return '';
  if (isNonImageTag(tag)) return '';
  return pickAttr(tag, ['href', 'url']);
}

/** 惰性加载的站点把真图放在 data-src / data-original，src 往往是占位图。 */
function pickImgSrc(tag: string): string {
  const direct = pickAttr(tag, ['data-src', 'data-original', 'data-lazy-src', 'data-actualsrc', 'src']);
  if (direct) return direct;
  const srcset = pickAttr(tag, ['srcset', 'data-srcset']);
  if (srcset) return srcset.split(/[\s,]+/)[0] ?? '';
  return '';
}

/**
 * 从单条 RSS/Atom 条目里找封面图：优先自身声明的 enclosure / media 标签，
 * 其次取正文（content:encoded / description）里的第一张 <img>。
 * 正文 HTML 常被整体转义（`&lt;img src=...&gt;`），所以先解码再找。
 * 只接受可公开访问的 http(s) 图片，音频视频附件与统计像素一律跳过。
 */
export function extractItemImage(block: string, baseUrl: string): string | undefined {
  const candidates: string[] = [];
  for (const tag of block.match(IMAGE_TAG_PATTERN) ?? []) {
    if (isNonImageTag(tag)) continue;
    const url = pickTagUrl(tag);
    if (url) candidates.push(url);
  }
  for (const tag of block.match(LINK_TAG_PATTERN) ?? []) {
    const url = pickLinkEnclosure(tag);
    if (url) candidates.push(url);
  }
  // 单次解码就能覆盖绝大多数源；双层转义的再解一次。
  const rawHtml = stripCdata(getTagValue(block, ['content:encoded', 'content', 'description', 'summary']));
  const html = decodeHtmlEntities(decodeHtmlEntities(rawHtml));
  // 前几张图都收进候选：占位图、统计像素会被后面过滤掉，不会因为第一张不合格就整条没图。
  for (const tag of (html.match(/<img\b[^>]*>/gi) ?? []).slice(0, 10)) {
    const src = pickImgSrc(tag);
    if (src) candidates.push(src);
  }

  for (const raw of candidates) {
    if (!raw || raw.startsWith('data:')) continue;
    let resolved = '';
    try {
      const u = new URL(decodeHtmlEntities(raw), baseUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      resolved = u.toString();
    } catch {
      continue;
    }
    if (!isSafePublicHttpUrl(resolved)) continue;
    const lower = resolved.toLowerCase();
    if (/(?:feedburner|doubleclick|google-analytics)\./.test(lower) || /\/pixel|1x1\.(?:gif|png)/.test(lower)) continue;
    if (/\/(?:blank|spacer|loading|lazy)\.(?:gif|png|svg)/.test(lower) || /placeholder\.(?:gif|png|svg)/.test(lower)) continue;
    if (lower.endsWith('.svg')) continue;
    return resolved;
  }
  return undefined;
}

export function parseFeedXml(xml: string, baseUrl: string): ParsedFeedItem[] {
  const items: ParsedFeedItem[] = [];
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? xml.match(/<entry\b[\s\S]*?<\/entry>/gi) ?? [];
  const seen = new Set<string>();

  for (const block of blocks.slice(0, 50)) {
    const rawTitle = getTagValue(block, ['title']);
    const title = stripTags(rawTitle).slice(0, 300);
    const isAtom = /^<entry\b/i.test(block.trim());
    let rawLink = isAtom ? extractAtomLink(block) : stripCdata(getTagValue(block, ['link'])).trim();
    if (!rawLink) rawLink = extractAtomLink(block);
    if (!title || !rawLink) continue;

    let resolved = '';
    try {
      const u = new URL(rawLink, baseUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      resolved = u.toString();
    } catch {
      continue;
    }
    if (!isSafePublicHttpUrl(resolved)) continue;
    const canonical = canonicalizeUrl(resolved);
    if (seen.has(canonical)) continue;
    seen.add(canonical);

    const summary = stripTags(getTagValue(block, ['description', 'summary', 'content:encoded', 'content'])).slice(0, 500);
    const rawDate = getTagValue(block, ['pubDate', 'published', 'updated', 'dc:date']).trim();
    const parsedDate = rawDate ? Date.parse(rawDate) : NaN;
    const imageUrl = extractItemImage(block, baseUrl);
    items.push({
      title,
      url: resolved,
      summary,
      publishedAt: Number.isFinite(parsedDate) ? parsedDate : 0,
      ...(imageUrl ? { imageUrl } : {}),
    });
  }
  return items;
}

export function discoverFeedLinks(html: string, baseUrl: string): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  const linkTags = html.match(/<link\b[^>]*>/gi) ?? [];
  for (const tag of linkTags) {
    const typeMatch = tag.match(/\btype\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const hrefMatch = tag.match(/\bhref\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const relMatch = tag.match(/\brel\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!hrefMatch) continue;
    const type = (typeMatch?.[2] ?? typeMatch?.[3] ?? typeMatch?.[4] ?? '').toLowerCase();
    const rel = (relMatch?.[2] ?? relMatch?.[3] ?? relMatch?.[4] ?? '').toLowerCase();
    const isFeedType = type.includes('rss') || type.includes('atom') || ((type === 'text/xml' || type === 'application/xml') && typeMatch !== null);
    if (!isFeedType || (rel && !rel.includes('alternate'))) continue;
    const href = hrefMatch[2] ?? hrefMatch[3] ?? hrefMatch[4] ?? '';
    try {
      const u = new URL(href, baseUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      const resolved = u.toString();
      if (!isSafePublicHttpUrl(resolved)) continue;
      if (!seen.has(resolved)) {
        seen.add(resolved);
        results.push(resolved);
      }
    } catch {
      // ignore malformed URLs
    }
  }
  return results.slice(0, 5);
}

export function extractPageTitle(html: string): string {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch?.[1]) return stripTags(titleMatch[1]).slice(0, 200);
  const ogMatch = html.match(/<meta\b[^>]*property\s*=\s*["']og:title["'][^>]*>/i);
  if (ogMatch) {
    const content = ogMatch[0].match(/content\s*=\s*("([^"]*)"|'([^']*)')/i);
    if (content) return decodeHtmlEntities(content[2] ?? content[3] ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  }
  return '';
}

export function extractReadableText(html: string): string {
  const withoutBoilerplate = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<aside\b[\s\S]*?<\/aside>/gi, ' ')
    .replace(/<iframe\b[\s\S]*?<\/iframe>/gi, ' ');

  const articleBlocks = withoutBoilerplate.match(/<article\b[\s\S]*?<\/article>/gi) ?? [];
  let body = '';
  if (articleBlocks.length > 0) {
    const joined = articleBlocks.join('\n');
    if (stripTags(joined).length >= 100) body = joined;
  }
  if (!body) {
    const mainMatch = withoutBoilerplate.match(/<main\b[\s\S]*?<\/main>/i);
    if (mainMatch && stripTags(mainMatch[0]).length >= 100) body = mainMatch[0];
  }
  if (!body) {
    const bodyMatch = withoutBoilerplate.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    body = bodyMatch?.[1] ?? withoutBoilerplate;
  }

  const withNewlines = body.replace(/<\/(p|div|h[1-6]|li|tr|section|article|blockquote)>/gi, '\n').replace(/<br\b[^>]*>/gi, '\n');
  const lines = withNewlines
    .split('\n')
    .map((line) => stripTags(line))
    .filter((line) => line.length >= 2);
  const deduped: string[] = [];
  for (const line of lines) {
    if (deduped[deduped.length - 1] !== line) deduped.push(line);
  }
  return deduped.join('\n').slice(0, 30_000);
}

export async function hashText(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  }
  let h = 2166136261;
  for (const byte of data) {
    h ^= byte;
    h = Math.imul(h, 16777619);
  }
  return `fnv_${(h >>> 0).toString(16)}_${data.length}`;
}

const DYNAMIC_META_LINE_PATTERNS: RegExp[] = [
  /^(?:更新(?:时间|于)?|最后更新(?:时间)?|发布时间|发布日期|当前时间|last\s+updated|updated|published(?:\s+on)?)\s*[:：]?\s*[\d年月日\/\-.:：\s上午下午apmAMPMPM小时分钟秒前]+$/i,
  /^(?:阅读|浏览|点击|点赞|评论|分享|收藏)(?:数|量)?\s*[:：]?\s*\d+[\+kKwW万千]?$/,
  /^(?:views?|clicks?|likes?|comments?|shares?)\s*[:：]?\s*\d+[\+kKmM]?$/i,
];

export function normalizeContentForHash(text: string): string {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t\u3000]+/g, ' ').trim())
    .filter((line) => {
      if (line.length < 2) return false;
      return !DYNAMIC_META_LINE_PATTERNS.some((pattern) => pattern.test(line));
    });

  const deduped: string[] = [];
  for (const line of lines) {
    if (deduped[deduped.length - 1] !== line) deduped.push(line);
  }
  return deduped.join('\n');
}

function splitSentences(text: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of text.split(/[\n。！？!?]+/)) {
    const sentence = raw.trim();
    if (sentence.length < 12 || sentence.length > 300) continue;
    if (seen.has(sentence)) continue;
    seen.add(sentence);
    result.push(sentence);
  }
  return result;
}

function splitLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length >= 2 && line.length <= 400);
}

export interface ContentChangeAnalysis {
  meaningful: boolean;
  important: boolean;
  summary: string;
  added: string[];
  removed: string[];
  deltaPercent: number;
}

export function analyzeContentChange(
  oldText: string,
  newText: string,
  options: { titleChanged?: boolean } = {},
): ContentChangeAnalysis {
  const titleChanged = Boolean(options.titleChanged);
  const normalizedOld = normalizeContentForHash(oldText);
  const normalizedNew = normalizeContentForHash(newText);
  const oldLen = normalizedOld.length;
  const newLen = normalizedNew.length;
  const deltaPercent = oldLen > 0 ? ((newLen - oldLen) / oldLen) * 100 : newLen > 0 ? 100 : 0;
  const deltaText = `${deltaPercent >= 0 ? '+' : ''}${deltaPercent.toFixed(1)}%`;

  if (normalizedOld === normalizedNew && !titleChanged) {
    return { meaningful: false, important: false, summary: '页面内容无实质变化', added: [], removed: [], deltaPercent: 0 };
  }

  const oldSentences = splitSentences(normalizedOld);
  const newSentences = splitSentences(normalizedNew);
  const oldSentenceSet = new Set(oldSentences);
  const newSentenceSet = new Set(newSentences);
  let added = newSentences.filter((sentence) => !oldSentenceSet.has(sentence));
  let removed = oldSentences.filter((sentence) => !newSentenceSet.has(sentence));

  if (added.length === 0 && removed.length === 0) {
    const oldLines = splitLines(normalizedOld);
    const newLines = splitLines(normalizedNew);
    const oldLineSet = new Set(oldLines);
    const newLineSet = new Set(newLines);
    added = newLines.filter((line) => !oldLineSet.has(line));
    removed = oldLines.filter((line) => !newLineSet.has(line));
  }

  const changedChars = [...added, ...removed].reduce((sum, part) => sum + part.length, 0);
  const changedUnits = added.length + removed.length;
  const ratio = changedChars / Math.max(oldLen, newLen, 1);

  if (changedUnits === 0) {
    if (titleChanged) {
      return {
        meaningful: true,
        important: true,
        summary: '页面标题发生了变化，建议查看最新内容。',
        added: [],
        removed: [],
        deltaPercent,
      };
    }
    return { meaningful: false, important: false, summary: '页面内容无实质变化', added: [], removed: [], deltaPercent };
  }

  // 单处极小改动（如一个计数或错别字）且篇幅几乎没变，视为噪声。
  if (!titleChanged && changedChars < 12 && Math.abs(deltaPercent) < 2) {
    return { meaningful: false, important: false, summary: '页面仅有细微调整', added: [], removed: [], deltaPercent };
  }

  const important =
    titleChanged ||
    changedChars >= 60 ||
    ratio >= 0.1 ||
    added.length >= 2 ||
    removed.length >= 2;

  let summary: string;
  if (added.length > 0) {
    const snippets = added
      .slice(0, 2)
      .map((sentence) => `「${sentence.slice(0, 56)}${sentence.length > 56 ? '…' : ''}」`)
      .join('、');
    const removedNote = removed.length > 0 ? `，移除/替换 ${removed.length} 处` : '';
    summary = `发现新增内容：${snippets}（共 ${added.length} 处新段落${removedNote}，篇幅变化 ${deltaText}）`;
  } else if (removed.length > 0) {
    const snippets = removed
      .slice(0, 2)
      .map((sentence) => `「${sentence.slice(0, 56)}${sentence.length > 56 ? '…' : ''}」`)
      .join('、');
    summary = `页面移除了部分内容：${snippets}（共 ${removed.length} 处，篇幅变化 ${deltaText}）`;
  } else {
    summary = titleChanged ? '页面标题发生了变化，建议查看最新内容。' : `页面内容有一些调整（篇幅变化 ${deltaText}）`;
  }

  return { meaningful: true, important, summary, added, removed, deltaPercent };
}

export function summarizeContentChange(oldText: string, newText: string): string {
  return analyzeContentChange(oldText, newText).summary;
}

export interface DiffLine {
  type: 'same' | 'added' | 'removed';
  text: string;
}

export function buildTextDiff(oldText: string, newText: string, maxLines = 160): DiffLine[] {
  const oldLines = splitLines(normalizeContentForHash(oldText)).slice(0, 300);
  const newLines = splitLines(normalizeContentForHash(newText)).slice(0, 300);
  const n = oldLines.length;
  const m = newLines.length;
  if (n === 0 && m === 0) return [];

  const width = m + 1;
  const table = new Uint16Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        oldLines[i] === newLines[j]
          ? table[(i + 1) * width + (j + 1)]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + (j + 1)]!);
    }
  }

  const full: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (oldLines[i] === newLines[j]) {
      full.push({ type: 'same', text: oldLines[i]! });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j]! >= table[i * width + (j + 1)]!) {
      full.push({ type: 'removed', text: oldLines[i]! });
      i += 1;
    } else {
      full.push({ type: 'added', text: newLines[j]! });
      j += 1;
    }
  }
  while (i < n) full.push({ type: 'removed', text: oldLines[i++]! });
  while (j < m) full.push({ type: 'added', text: newLines[j++]! });

  const changedIndexes = full.map((line, index) => (line.type === 'same' ? -1 : index)).filter((index) => index >= 0);
  if (changedIndexes.length === 0) return [];

  const start = Math.max(0, changedIndexes[0]! - 2);
  const end = Math.min(full.length, changedIndexes[changedIndexes.length - 1]! + 3);
  const windowed = full.slice(start, end);

  if (windowed.length <= maxLines) return windowed;

  const headCount = Math.floor(maxLines * 0.7);
  const tailCount = maxLines - headCount - 1;
  return [
    ...windowed.slice(0, headCount),
    { type: 'same', text: '……' },
    ...windowed.slice(windowed.length - tailCount),
  ];
}

export function parseSearchResultsHtml(html: string, engine: 'baidu' | 'bing' | 'duckduckgo'): ParsedFeedItem[] {
  const results: ParsedFeedItem[] = [];
  const seen = new Set<string>();

  if (engine === 'duckduckgo') {
    const allAnchors = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) ?? [];
    for (const anchor of allAnchors) {
      if (!/class\s*=\s*["'][^"']*result__a/.test(anchor)) continue;
      const hrefMatch = anchor.match(/href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const titleMatch = anchor.match(/>([\s\S]*?)<\/a>/i);
      if (!hrefMatch || !titleMatch) continue;
      let href = hrefMatch[2] ?? hrefMatch[3] ?? hrefMatch[4] ?? '';
      if (href.startsWith('//')) href = `https:${href}`;
      try {
        const u = new URL(href);
        const uddg = u.searchParams.get('uddg');
        if (uddg) href = uddg;
        const resolved = new URL(href).toString();
        if (!isSafePublicHttpUrl(resolved)) continue;
        const canonical = canonicalizeUrl(resolved);
        const title = stripTags(titleMatch[1]!).slice(0, 300);
        if (!title || seen.has(canonical)) continue;
        const uHost = new URL(resolved).hostname;
        if (/duckduckgo\.com$/.test(uHost) || /bing\.com$/.test(uHost)) continue;
        seen.add(canonical);
        results.push({ title, url: canonical, summary: '', publishedAt: 0 });
      } catch {
        // skip invalid URLs
      }
      if (results.length >= 12) break;
    }
  } else if (engine === 'baidu') {
    const allAnchors = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) ?? [];
    for (const anchor of allAnchors) {
      const hrefMatch = anchor.match(/href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const titleMatch = anchor.match(/>([\s\S]*?)<\/a>/i);
      if (!hrefMatch || !titleMatch) continue;
      let href = hrefMatch[2] ?? hrefMatch[3] ?? hrefMatch[4] ?? '';
      if (href.startsWith('//')) href = `https:${href}`;
      if (!/baidu\.com\/(?:link|redirect)\?/i.test(href)) continue;
      try {
        const resolved = new URL(href).toString();
        if (!isSafePublicHttpUrl(resolved)) continue;
        const canonical = canonicalizeUrl(resolved);
        const title = stripTags(titleMatch[1]!).slice(0, 300);
        if (!title || title.length < 4 || seen.has(canonical)) continue;
        seen.add(canonical);
        results.push({ title, url: canonical, summary: '', publishedAt: 0 });
      } catch {
        // skip invalid Baidu redirect links
      }
      if (results.length >= 12) break;
    }
  } else {
    const blocks = html.match(/<li\b[^>]*class\s*=\s*["'][^"']*b_algo[^"']*["'][^>]*>[\s\S]*?<\/li>/gi) ?? [];
    for (const block of blocks) {
      const h2 = block.match(/<h2\b[^>]*>[\s\S]*?<\/h2>/i)?.[0] ?? '';
      const aTag = h2.match(/<a\b[^>]*>([\s\S]*?)<\/a>/i);
      if (!aTag) continue;
      const hrefMatch = aTag[0].match(/href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const href = hrefMatch ? hrefMatch[2] ?? hrefMatch[3] ?? hrefMatch[4] ?? '' : '';
      try {
        const resolved = new URL(href).toString();
        if (!resolved.startsWith('http')) continue;
        if (!isSafePublicHttpUrl(resolved)) continue;
        const host = new URL(resolved).hostname;
        if (/bing\.com$|microsoft\.com$/.test(host)) continue;
        const canonical = canonicalizeUrl(resolved);
        const title = stripTags(aTag[1]!).slice(0, 300);
        if (!title || seen.has(canonical)) continue;
        seen.add(canonical);
        const p = block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] ?? '';
        results.push({ title, url: resolved, summary: stripTags(p).slice(0, 400), publishedAt: 0 });
      } catch {
        // ignore
      }
      if (results.length >= 12) break;
    }
  }
  return results;
}
