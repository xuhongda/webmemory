import { getLocaleProfile, type LocaleId } from './localeProfile';

/** 域名后缀与站点名的过滤词表：与语言无关，沿用中文包（含 com/org/net 等）。 */
const DOMAIN_STOPWORDS = getLocaleProfile('zh-CN').stopwords;

const ALLOWED_SHORT_LATIN = new Set(['ai', 'go', 'js', 'ts', 'db', 'os', 'ui', 'ux', 'qa', 'ml', 'llm', 'sql', 'css', 'vue', 'c++', 'c#', '.net', 'rag', 'gpu', 'cpu']);

/** 分词器按语言各建一份：zh 用词级切分，en 等按空格切分，切换语言不重建。 */
const segmenters = new Map<string, Intl.Segmenter | null>();

function getSegmenter(locale: string): Intl.Segmenter | null {
  if (segmenters.has(locale)) return segmenters.get(locale) ?? null;
  let created: Intl.Segmenter | null = null;
  try {
    created = typeof Intl !== 'undefined' && 'Segmenter' in Intl
      ? new Intl.Segmenter(locale, { granularity: 'word' })
      : null;
  } catch {
    created = null;
  }
  segmenters.set(locale, created);
  return created;
}

export function cleanTitleForAnalysis(title: string): string {
  const trimmed = title.replace(/\s+/g, ' ').trim();
  const parts = trimmed.split(/\s+[|｜—–-]\s+|\s*_\s*/).filter(Boolean);
  if (parts.length > 1) {
    const first = parts[0]!.trim();
    if (first.length >= 4) return first;
  }
  return trimmed.replace(/[-_](知乎|百度|CSDN|掘金|博客园|简书|SegmentFault|微信公众号|腾讯云|阿里云).*$/i, '').trim();
}

const BOUNDARY_CHARS = new Set(['的', '了', '是', '在', '和', '与', '或', '及', '对', '为', '以', '从', '到', '有', '无', '不', '也', '都', '就', '还', '把', '被', '让']);

function isValidToken(token: string, stopwords: ReadonlySet<string>): boolean {
  const lower = token.toLowerCase();
  if (!lower || stopwords.has(lower)) return false;
  if (/^\d+$/.test(lower) || !/[a-z0-9\u4e00-\u9fa5]/i.test(lower)) return false;
  if (/^[\u4e00-\u9fa5]+$/.test(lower)) {
    if (lower.length < 2 || lower.length > 8) return false;
    if (BOUNDARY_CHARS.has(lower[0]!) || BOUNDARY_CHARS.has(lower[lower.length - 1]!)) return false;
    return true;
  }
  if (lower.length < 2) return false;
  if (lower.length <= 2 && !ALLOWED_SHORT_LATIN.has(lower)) return false;
  return lower.length <= 32;
}

/**
 * 返回词项及其相对权重：ICU 分词器给出的完整词权重视为 1，
 * 补充的 CJK 二元组（用于召回跨词复合概念）权重为 0.4，避免“量数/据库”等跨词碎片盖过真实词。
 */
export function tokenizeWeighted(text: string, locale: LocaleId = 'zh-CN'): Map<string, number> {
  const clean = text.toLowerCase();
  const localeProfile = getLocaleProfile(locale);
  const stopwords = localeProfile.stopwords;
  const seg = getSegmenter(localeProfile.segmenterLocale);
  const weighted = new Map<string, number>();
  if (seg) {
    for (const item of seg.segment(clean)) {
      const value = item.segment.toLowerCase();
      if (item.isWordLike && isValidToken(value, stopwords)) weighted.set(value, 1);
    }
  }
  // CJK 二元组只对中文类语言生效：其他语言里没有这层召回，避免把字符碎片塞进词表。
  if (localeProfile.cjk) {
    const cjkRuns = clean.match(/[\u4e00-\u9fa5]{2,}/g) ?? [];
    for (const run of cjkRuns) {
      for (let i = 0; i < run.length - 1; i += 1) {
        const bigram = run.slice(i, i + 2);
        if (isValidToken(bigram, stopwords) && !weighted.has(bigram)) weighted.set(bigram, 0.4);
      }
    }
  }
  if (weighted.size === 0 && !seg) {
    const matches = clean.match(/[\u4e00-\u9fa5]{2,6}|[a-z][a-z0-9+#.-]{1,31}/g) ?? [];
    for (const item of matches) if (isValidToken(item, stopwords)) weighted.set(item, 1);
  }
  if (weighted.size === 0) {
    const latin = clean.match(/[a-z][a-z0-9+#.-]{1,31}/g) ?? [];
    for (const item of latin) if (isValidToken(item, stopwords)) weighted.set(item, 1);
  }
  return weighted;
}

export function tokenize(text: string, locale: LocaleId = 'zh-CN'): string[] {
  return Array.from(tokenizeWeighted(text, locale).keys());
}

export function domainTokens(domain: string): string[] {
  const parts = domain.toLowerCase().split('.').filter((part) => part && !DOMAIN_STOPWORDS.has(part) && !['www', 'm', 'zh', 'en', 'developer', 'blog', 'docs'].includes(part));
  const main = parts.length > 1 && /^\d+$/.test(parts[parts.length - 1]!) ? parts : parts.slice(0, -1);
  const chosen = main.length > 0 ? main : parts;
  return chosen.filter((item) => item.length >= 2 && item.length <= 24).slice(0, 3);
}

export interface TermInput {
  title: string;
  domain: string;
  searchQuery?: string | null;
}

export function buildRawTermCounts(input: TermInput, locale: LocaleId = 'zh-CN'): Map<string, number> {
  const counts = new Map<string, number>();
  const addWeighted = (weighted: Map<string, number>, weight: number) => {
    for (const [token, w] of weighted) counts.set(token, (counts.get(token) ?? 0) + weight * w);
  };
  addWeighted(tokenizeWeighted(cleanTitleForAnalysis(input.title), locale), 3);
  for (const domainToken of domainTokens(input.domain)) counts.set(domainToken, (counts.get(domainToken) ?? 0) + 1.5);
  if (input.searchQuery) addWeighted(tokenizeWeighted(input.searchQuery, locale), 4);
  return counts;
}

export function normalizeVector(vector: Record<string, number>): Record<string, number> {
  let norm = 0;
  for (const value of Object.values(vector)) norm += value * value;
  if (norm === 0) return {};
  norm = Math.sqrt(norm);
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(vector)) {
    if (value > 0) result[key] = value / norm;
  }
  return result;
}

export function buildTermVector(input: TermInput, locale: LocaleId = 'zh-CN'): Record<string, number> {
  const counts = buildRawTermCounts(input, locale);
  const top = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 40);
  const vector: Record<string, number> = {};
  for (const [term, weight] of top) vector[term] = 1 + Math.log(weight);
  return normalizeVector(vector);
}

export function cosineSimilarity(a: Record<string, number>, b: Record<string, number>): number {
  let dot = 0;
  for (const [key, value] of Object.entries(a)) {
    const other = b[key];
    if (other !== undefined) dot += value * other;
  }
  return dot;
}

export function topTerms(vector: Record<string, number>, limit = 5): string[] {
  return Object.entries(vector)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([term]) => term);
}
