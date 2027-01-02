import { canonicalizeUrl, isSearchEngineUrl } from './canonical';
import { buildRawTermCounts, cosineSimilarity, normalizeVector, tokenizeWeighted } from './textFeatures';
import { cosineMatchProfile, type InterestProfile, type TopicInterestVector } from './interestProfile';
import { isSafePublicHttpUrl } from '../utils/urlSafety';
import type { HotPlatformId, RecommendationSourceType } from '../types';
import { RANKING_PROFILE, resolveGateThresholds, type GateThresholds } from './rankingProfile';
import type { LocaleId } from './localeProfile';

const S = RANKING_PROFILE.scoring;

export interface RawCandidateItem {
  externalId: string;
  url: string;
  title: string;
  summary: string;
  sourceTitle: string;
  sourceDomain: string;
  publishedAt: number;
  sourceType: RecommendationSourceType;
  /** 条目自带的封面图，随打分一路带到存储层与卡片。 */
  imageUrl?: string;
  /** 仅 hot：来源平台与榜单名次（名次只做内部排序，不展示）。 */
  hotPlatform?: HotPlatformId;
  hotRank?: number;
  /** 题材家族：热点打散与消费反馈都用它。 */
  family?: string;
}

export interface ScoredCandidate extends RawCandidateItem {
  score: number;
  relevance?: number;
  reasons: string[];
  matchedTopicTitle?: string;
  topicKey?: string;
}

interface InternalScored extends ScoredCandidate {
  vector: Record<string, number>;
}

interface ItemSignals {
  vector: Record<string, number>;
  relevance: number;
  topic?: TopicInterestVector;
  intentBoost: number;
  bestIntentQuery: string;
  negativePenalty: number;
  domainAffinity: number;
  freshness: number;
  explicitSearchBonus: number;
}

const LOW_QUALITY_PATH_PATTERN = /\/(tag|tags|category|categories|author|login|signin|signup|register)(\/|$)/i;

export function isLowQualityCandidate(item: Pick<RawCandidateItem, 'url' | 'title' | 'summary'>): boolean {
  const title = item.title.replace(/\s+/g, ' ').trim();
  if (title.length < S.dedupe.minTitleLength || title.length > S.dedupe.maxTitleLength) return true;
  try {
    const path = new URL(item.url).pathname;
    if (LOW_QUALITY_PATH_PATTERN.test(path)) return true;
  } catch {
    return true;
  }
  if (/^(点击|详情|阅读全文|全文|最新|列表)/.test(title) && title.length < 12) return true;
  return false;
}

function computeItemVector(
  title: string,
  summary: string,
  locale: LocaleId = 'zh-CN',
): { vector: Record<string, number>; tokens: Set<string> } {
  const titleCounts = buildRawTermCounts({ title, domain: '' }, locale);
  const summaryWeighted = tokenizeWeighted(summary.slice(0, 400), locale);
  const counts = new Map<string, number>();
  for (const [term, w] of titleCounts) counts.set(term, w * 2);
  for (const [term, w] of summaryWeighted) counts.set(term, (counts.get(term) ?? 0) + w * 0.6);
  const raw: Record<string, number> = {};
  for (const [term, weight] of Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 45)) {
    raw[term] = 1 + Math.log(weight);
  }
  const vector = normalizeVector(raw);
  return { vector, tokens: new Set(counts.keys()) };
}

function hashExternalId(url: string): string {
  let h = 0x811c9dc5;
  const key = canonicalizeUrl(url);
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `ext_${(h >>> 0).toString(36)}_${key.length}`;
}

/**
 * 只算「标题/摘要与画像的相关性」，不套完整打分与门槛。
 * 热点候选需要按置信度自己定门槛（冷启动要放宽），所以单独暴露这一步。
 */
export function scoreTextRelevance(
  title: string,
  summary: string,
  profile: InterestProfile,
  locale: LocaleId = 'zh-CN',
): number {
  const { vector } = computeItemVector(title, summary, locale);
  return cosineMatchProfile(vector, profile).score;
}

export function makeExternalId(url: string): string {
  return hashExternalId(url);
}

function normalizeTitleKey(title: string): string {
  return title.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}

function titleBigrams(key: string): Set<string> {
  const grams = new Set<string>();
  if (key.length < 2) {
    if (key) grams.add(key);
    return grams;
  }
  for (let i = 0; i < key.length - 1; i += 1) grams.add(key.slice(i, i + 2));
  return grams;
}

function isNearDuplicateTitle(aKey: string, bKey: string): boolean {
  if (aKey.length < S.dedupe.minTitleLength || bKey.length < S.dedupe.minTitleLength) return false;
  if (aKey === bKey) return true;
  const aGrams = titleBigrams(aKey);
  const bGrams = titleBigrams(bKey);
  let inter = 0;
  for (const gram of aGrams) if (bGrams.has(gram)) inter += 1;
  const union = aGrams.size + bGrams.size - inter;
  return union > 0 && inter / union >= S.dedupe.nearDuplicate;
}

function computeSignals(
  item: RawCandidateItem,
  profile: InterestProfile,
  now: number,
  locale: LocaleId = 'zh-CN',
): ItemSignals {
  const { vector, tokens } = computeItemVector(item.title, item.summary, locale);
  const { score: relevance, topic } = cosineMatchProfile(vector, profile);

  let intentBoost = 0;
  let bestIntentQuery = '';
  for (const q of profile.unresolvedQueries) {
    if (q.terms.length === 0) continue;
    let matched = 0;
    for (const t of q.terms) if (tokens.has(t)) matched += 1;
    const ratio = matched / Math.min(3, q.terms.length);
    if (ratio >= S.intent.ratio && q.query.length >= 2) {
      const boost = Math.min(
        S.intent.cap,
        ratio * S.intent.weight + Math.min(S.intent.queryCountCap, q.count ?? 0),
      );
      if (boost > intentBoost) {
        intentBoost = boost;
        bestIntentQuery = q.query;
      }
    }
  }

  let negativePenalty = 0;
  for (const [term, value] of Object.entries(vector)) {
    const neg = profile.negativeWeights[term];
    if (neg) negativePenalty += Math.min(S.negative.perTermCap, neg * S.negative.factor) * value;
  }
  negativePenalty = Math.min(S.negative.cap, negativePenalty * S.negative.scale);

  const ageDays = item.publishedAt > 0 ? Math.max(0, (now - item.publishedAt) / 86_400_000) : null;
  // 新鲜度只作微调，不再让“新发布”把低相关内容抬进推荐列表。
  const freshness =
    ageDays === null ? S.freshnessUnknown : S.freshnessMax * Math.exp(-ageDays / S.freshnessDecayDays);
  const domainAffinity = Math.min(
    S.domainAffinityCap,
    Math.max(0, profile.preferredDomains[item.sourceDomain] ?? 0) * S.domainAffinityWeight,
  );
  const explicitSearchBonus = item.sourceType === 'search' ? S.searchBonus : 0;

  return { vector, relevance, topic, intentBoost, bestIntentQuery, negativePenalty, domainAffinity, freshness, explicitSearchBonus };
}

function naturalReason(item: RawCandidateItem, s: ItemSignals, fallback?: string): string {
  if (s.bestIntentQuery) return `正好贴合你最近在找的「${s.bestIntentQuery}」`;
  if (s.topic && s.relevance >= S.reason.topicRelevance) {
    return s.topic.key.startsWith('custom_')
      ? `契合你主动添加的兴趣「${s.topic.title}」`
      : `你最近在关注「${s.topic.title}」，这篇正好接着这个话题`;
  }
  if (s.domainAffinity >= 2 && s.relevance >= S.reason.domainRelevance) return `来自你常看的 ${item.sourceDomain}，主题也与你的兴趣相符`;
  if (item.sourceType === 'search') return '来自你确认的公开搜索，与你的兴趣方向接近';
  return fallback && fallback.length > 0 ? fallback : '与你的近期阅读兴趣比较接近';
}

function canonicalOf(url: string): string | null {
  try {
    return canonicalizeUrl(url);
  } catch {
    return null;
  }
}

export function scoreCandidates(
  items: RawCandidateItem[],
  profile: InterestProfile,
  knownCanonicalUrls: Set<string>,
  now = Date.now(),
  /** 相关性门槛随语言微调：分词召回弱的语言门槛更低，避免整批被滤空。 */
  locale: LocaleId = 'zh-CN',
  /** 门槛显式传入：调用方拥有策略，评测可以拿它做参数扫描。 */
  gate: GateThresholds = resolveGateThresholds(locale),
): ScoredCandidate[] {
  const internal: InternalScored[] = [];
  const fallbackPool: Array<{
    item: RawCandidateItem;
    s: ItemSignals;
    titleKey: string;
    externalId: string;
  }> = [];
  const seenCanonical = new Set<string>();
  const seenTitleKeys: string[] = [];

  for (const item of items) {
    // 热点条目的链接本来就是「话题指向站内搜索」，不该被搜索页过滤器整批扣掉；
    // 其余来源仍按老规矩：搜索页不是内容，不进候选。
    if (!item.url || (item.sourceType !== 'hot' && isSearchEngineUrl(item.url))) continue;
    if (!isSafePublicHttpUrl(item.url)) continue;
    if (isLowQualityCandidate(item)) continue;
    const canonical = canonicalOf(item.url);
    if (!canonical || knownCanonicalUrls.has(canonical) || seenCanonical.has(canonical)) continue;
    seenCanonical.add(canonical);

    const titleKey = normalizeTitleKey(item.title);
    if (titleKey.length >= S.dedupe.minTitleLength && seenTitleKeys.some((prev) => isNearDuplicateTitle(prev, titleKey))) continue;

    const s = computeSignals(item, profile, now, locale);
    const relevanceTerm = s.relevance * S.relevanceWeight;
    const isSearch = item.sourceType === 'search';
    const passesRelevanceGate = isSearch
      ? s.relevance >= gate.searchRelevance || s.intentBoost > 0
      : s.relevance >= gate.defaultRelevance ||
        s.intentBoost >= S.intent.gate ||
        (s.domainAffinity >= gate.domainAffinity && s.relevance >= gate.domainAffinityRelevance);
    const rawScore = relevanceTerm + s.intentBoost + s.freshness + s.domainAffinity + s.explicitSearchBonus - s.negativePenalty;
    const score = Math.max(0, Math.min(100, Math.round(rawScore)));
    // 精确率由上方 passesRelevanceGate 把关；分数下限只剔除低分噪声，
    // 避免与 0.14 相关性门槛冲突（0.14*80 + 新鲜度 12 的理论下限仅约 23 分）。
    if (passesRelevanceGate && score >= (isSearch ? gate.minScoreSearch : gate.minScoreDefault)) {
      if (titleKey.length >= S.dedupe.minTitleLength) seenTitleKeys.push(titleKey);
      internal.push({
        ...item,
        externalId: item.externalId || hashExternalId(item.url),
        score,
        relevance: Math.max(0, Math.min(100, Math.round(s.relevance * 100))),
        reasons: [naturalReason(item, s)],
        matchedTopicTitle: s.topic?.title,
        topicKey: s.topic?.key,
        vector: s.vector,
      });
      continue;
    }

    fallbackPool.push({
      item,
      s,
      titleKey,
      externalId: item.externalId || hashExternalId(item.url),
    });
  }

  // 画像为空、兴趣过窄或来源内容与画像暂时错位时，不直接返回空列表：
  // 仅在没有任何精准匹配时，从已抓取的合法候选中按新鲜度与偏好补位，
  // 一旦存在相关结果就不启用兜底，避免无关内容混进精准推荐。
  if (internal.length === 0 && fallbackPool.length > 0) {
    const seenFallbackTitles: string[] = [];
    for (const entry of fallbackPool) {
      if (entry.s.negativePenalty >= S.fallback.maxPenalty) continue;
      if (
        entry.titleKey.length >= S.dedupe.minTitleLength &&
        seenFallbackTitles.some((prev) => isNearDuplicateTitle(prev, entry.titleKey))
      ) {
        continue;
      }
      const { item, s } = entry;
      const isSearch = item.sourceType === 'search';
      const fallbackScore = Math.max(
        0,
        Math.min(
          S.fallback.scoreCap,
          Math.round(
            S.fallback.base +
              s.freshness +
              Math.min(S.fallback.domainBonusCap, Math.max(0, s.domainAffinity) * 1.5) +
              Math.min(S.fallback.relevanceBonusCap, s.relevance * 60) +
              (isSearch ? S.fallback.searchBonus : 0) -
              s.negativePenalty,
          ),
        ),
      );
      if (fallbackScore < S.fallback.minScore) continue;
      if (entry.titleKey.length >= S.dedupe.minTitleLength) seenFallbackTitles.push(entry.titleKey);
      const sourceName = item.sourceTitle || item.sourceDomain;
      const reason = s.domainAffinity >= 1
        ? `来自你常看的 ${item.sourceDomain}，为你补充近期新内容`
        : isSearch
          ? '来自你确认的公开搜索，为你补充近期内容'
          : `来自「${sourceName}」的近期内容，为你补充阅读视野`;
      internal.push({
        ...item,
        externalId: entry.externalId,
        score: fallbackScore,
        relevance: Math.max(0, Math.min(100, Math.round(s.relevance * 100))),
        reasons: [reason],
        vector: s.vector,
      });
    }
  }

  internal.sort((a, b) => b.score - a.score || b.publishedAt - a.publishedAt);
  return internal;
}

type StoredCandidateInput = RawCandidateItem & {
  score: number;
  relevance?: number;
  reasons: string[];
  topicKey?: string;
  matchedTopicTitle?: string;
  feedback?: 'up' | 'down';
  /** 题材家族：消费反馈按家族加权，做到「这一类内容」而不是「这一条」。 */
  family?: string;
};

/**
 * 对已缓存候选做即时重排：混合“入库时的原始分”与“当前兴趣画像实时分”，叠加点赞/点踩反馈。
 * 已读过的 URL、被屏蔽的主题仍会被过滤，因此用户纠正兴趣后立刻生效，无需等下次联网抓取。
 */
export function rerankStoredCandidates<T extends StoredCandidateInput>(
  items: T[],
  profile: InterestProfile,
  knownCanonicalUrls: Set<string>,
  now = Date.now(),
  /** 题材家族权重（0.7–1.3）：来自真实阅读反馈，缺省视为中性 1。 */
  familyAffinity: Record<string, number> = {},
  /** 输出语言：决定分词与停用词，进而决定相关性怎么算。 */
  locale: LocaleId = 'zh-CN',
): Array<T & { score: number; relevance: number; reasons: string[] }> {
  const hasPositiveProfile = Object.keys(profile.termWeights).length > 0;
  const seenCanonical = new Set<string>();
  const result: Array<T & { score: number; relevance: number; reasons: string[] }> = [];

  for (const item of items) {
    if (
      !item.url
      || (item.sourceType !== 'hot' && isSearchEngineUrl(item.url))
      || !isSafePublicHttpUrl(item.url)
    ) continue;
    const canonical = canonicalOf(item.url);
    if (!canonical || knownCanonicalUrls.has(canonical) || seenCanonical.has(canonical)) continue;
    seenCanonical.add(canonical);

    const s = computeSignals(item, profile, now, locale);
    const freshScore = Math.max(
      0,
      Math.min(
        100,
        s.relevance * S.relevanceWeight +
          s.intentBoost +
          s.freshness +
          s.domainAffinity +
          s.explicitSearchBonus -
          s.negativePenalty,
      ),
    );
    const base = hasPositiveProfile
      ? S.rerank.storedWeight * item.score + S.rerank.liveWeight * freshScore
      : item.score - s.negativePenalty * S.rerank.noProfilePenalty;
    const feedbackBoost = item.feedback === 'up' ? S.rerank.feedbackUp : 0;
    const affinity = item.family ? familyAffinity[item.family] ?? 1 : 1;
    const score = Math.max(0, Math.min(100, Math.round((base + feedbackBoost) * affinity)));
    const matchedFresh = s.topic && s.relevance >= S.reason.topicRelevance ? s.topic : undefined;

    result.push({
      ...item,
      score,
      relevance: Math.max(0, Math.min(100, Math.round(s.relevance * 100))),
      reasons: [naturalReason(item, s, item.reasons[0])],
      ...(matchedFresh ? { topicKey: matchedFresh.key, matchedTopicTitle: matchedFresh.title } : {}),
    });
  }

  const seenTitleKeys: string[] = [];
  return result
    .sort((a, b) => b.score - a.score || b.publishedAt - a.publishedAt)
    .filter((item) => {
      // 被点踩的条目随后会被隐藏，不应占用标题去重名额。
      if (item.feedback === 'down') return true;
      const titleKey = normalizeTitleKey(item.title);
      if (titleKey.length >= S.dedupe.minTitleLength && seenTitleKeys.some((prev) => isNearDuplicateTitle(prev, titleKey))) return false;
      if (titleKey.length >= S.dedupe.minTitleLength) seenTitleKeys.push(titleKey);
      return true;
    });
}

/**
 * 信息流的单域名额度：候选来自的站越少，每个站给得越多（否则 3 个源 × 4 条就只剩 12 篇）。
 * 但即便只有一两个源，也压在 ceil 以内，不让同一个站铺满整条流。
 */
export function resolvePerDomainCap(
  domainCount: number,
  poolLimit: number,
  base: number = RANKING_PROFILE.pool.perDomainBase,
  ceil: number = RANKING_PROFILE.pool.perDomainCeil,
): number {
  if (!Number.isFinite(domainCount) || domainCount <= 0) return base;
  return Math.max(base, Math.min(ceil, Math.ceil(poolLimit / domainCount)));
}

export function selectDiverseRecommendations<T extends ScoredCandidate>(
  scored: T[],
  limit: number = 12,
  lambda: number = RANKING_PROFILE.mmr.lambda,
  /** 单个来源域名最多贡献多少条；信息流需要更深的池子，但同站灌屏仍要被压住。 */
  maxPerDomain: number = RANKING_PROFILE.mmr.perDomain,
): T[] {
  const pool: Array<T & { vector: Record<string, number> }> = scored.map((item) => ({
    ...item,
    vector: computeItemVector(item.title, item.summary).vector,
  }));
  const selected: Array<T & { vector: Record<string, number> }> = [];
  const domainCounts = new Map<string, number>();
  const remaining = new Set(pool);

  while (selected.length < limit && remaining.size > 0) {
    let best: (typeof pool)[number] | null = null;
    let bestMmr = -Infinity;
    for (const candidate of remaining) {
      const domainCount = domainCounts.get(candidate.sourceDomain) ?? 0;
      if (domainCount >= maxPerDomain) continue;
      let maxSim = 0;
      for (const prev of selected) {
        const sim = cosineSimilarity(candidate.vector, prev.vector);
        if (sim > maxSim) maxSim = sim;
      }
      const mmr = lambda * (candidate.score / 100) - (1 - lambda) * maxSim;
      if (mmr > bestMmr) {
        bestMmr = mmr;
        best = candidate;
      }
    }
    if (!best) break;
    selected.push(best);
    domainCounts.set(best.sourceDomain, (domainCounts.get(best.sourceDomain) ?? 0) + 1);
    remaining.delete(best);
  }
  return selected.map((item) => {
    const { vector: _vector, ...rest } = item;
    return rest as unknown as T;
  });
}

/**
 * 按题材轮转交织：让首屏一眼看到多种内容，而不是被同一类灌满。
 * 只调整顺序、不丢条目；每一类内部仍保持传入时的分数顺序，
 * 第一屏通常就是“每类各取一条”的节奏。输入只有一类时原样返回。
 */
export function interleaveByCategory<T>(items: T[], categoryOf: (item: T) => string): T[] {
  if (items.length <= 2) return [...items];
  const order: string[] = [];
  const buckets = new Map<string, T[]>();
  for (const item of items) {
    const key = categoryOf(item) || 'other';
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      buckets.set(key, [item]);
      order.push(key);
    }
  }
  if (buckets.size <= 1) return [...items];

  const result: T[] = [];
  let round = 0;
  while (result.length < items.length) {
    let progressed = false;
    // 每轮把起点往后挪一个，避免“第一轮顺序 = 第二轮顺序”，双栏/双列时两列顶部会撞同一家。
    const offset = round % order.length;
    for (let step = 0; step < order.length; step += 1) {
      const key = order[(offset + step) % order.length]!;
      const bucket = buckets.get(key)!;
      if (round < bucket.length) {
        result.push(bucket[round]!);
        progressed = true;
        if (result.length >= items.length) break;
      }
    }
    if (!progressed) break;
    round += 1;
  }
  return result;
}
