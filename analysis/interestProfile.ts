import type { FeedbackValue, TopicBundle } from '../types';
import { cosineSimilarity, normalizeVector, tokenize } from './textFeatures';

export interface TopicInterestVector {
  key: string;
  title: string;
  weight: number;
  vector: Record<string, number>;
  confidence?: number;
  evidence?: string;
}

export interface InterestProfile {
  termWeights: Record<string, number>;
  negativeWeights: Record<string, number>;
  topicVectors: TopicInterestVector[];
  unresolvedQueries: Array<{ query: string; count: number; terms: string[]; topicKey?: string }>;
  preferredDomains: Record<string, number>;
}

export interface RecommendationFeedbackSignal {
  feedback: FeedbackValue;
  title: string;
  summary?: string;
  sourceDomain?: string;
}

export interface FavoriteSignal {
  title: string;
  summary?: string;
  sourceDomain?: string;
}

export interface InterestProfileOptions {
  blockedTopicKeys?: string[];
  customInterests?: string[];
  recommendationFeedback?: RecommendationFeedbackSignal[];
  favorites?: FavoriteSignal[];
}

export function buildInterestProfile(
  bundles: TopicBundle[],
  urlFeedback: Record<string, FeedbackValue> = {},
  options: InterestProfileOptions = {},
): InterestProfile {
  const globalTerms: Record<string, number> = {};
  const negativeWeights: Record<string, number> = {};
  const preferredDomains: Record<string, number> = {};
  const queryMap = new Map<string, { query: string; count: number; terms: string[]; topicKey?: string }>();
  const blockedTopics = new Set(options.blockedTopicKeys ?? []);

  const topicVectors: TopicInterestVector[] = [];
  for (const bundle of bundles) {
    const topic = bundle.topic;
    if (topic.status === 'archived' || blockedTopics.has(topic.key)) continue;
    const statusFactor = topic.status === 'active' ? 1 : 0.35;
    const baseConfidence = Math.min(
      0.85,
      0.3 + Math.min(0.3, topic.uniqueUrlCount * 0.05) + Math.min(0.25, topic.totalDwellMs / 3_600_000),
    );
    const explicitMeta = Boolean(topic.goalNote.trim() || topic.isCustomTitle);
    const confidence = Math.min(0.95, baseConfidence + (explicitMeta ? 0.15 : 0));
    // 低证据主题（如单页访问）按置信度降权，避免与长期主题同权稀释画像。
    const baseWeight =
      statusFactor * (0.6 + Math.log2(1 + Math.max(1, topic.heatScore) / 20)) * (0.35 + 0.65 * confidence);

    const vec: Record<string, number> = { ...topic.centroid };
    for (const kw of topic.keywords) vec[kw] = (vec[kw] ?? 0) + baseWeight * 0.35;
    if (topic.goalNote) {
      for (const term of tokenize(topic.goalNote)) vec[term] = (vec[term] ?? 0) + baseWeight * 2;
    }
    const normalized = normalizeVector(vec);
    const evidence = topic.goalNote.trim()
      ? `你填写了研究目标，且有 ${topic.uniqueUrlCount} 个相关浏览页面`
      : `${topic.uniqueUrlCount} 个相关页面${topic.totalDwellMs >= 60_000 ? `、停留约 ${Math.max(1, Math.round(topic.totalDwellMs / 60_000))} 分钟` : ''}（浏览行为推测）`;
    topicVectors.push({ key: topic.key, title: topic.title, weight: baseWeight, vector: normalized, confidence, evidence });

    for (const [term, value] of Object.entries(vec)) {
      globalTerms[term] = (globalTerms[term] ?? 0) + value * baseWeight;
    }

    for (const page of bundle.pages) {
      const feedback = urlFeedback[page.url];
      if (!page.isSearchPage) {
        preferredDomains[page.domain] = (preferredDomains[page.domain] ?? 0) + (baseWeight * page.valueScore) / 100;
      }
      if (feedback === 'up') {
        for (const term of tokenize(page.title)) globalTerms[term] = (globalTerms[term] ?? 0) + baseWeight * 0.5;
      } else if (feedback === 'down') {
        for (const term of tokenize(`${page.title} ${page.searchQueries.join(' ')}`)) {
          negativeWeights[term] = (negativeWeights[term] ?? 0) + baseWeight * 0.6;
        }
      }
    }

    for (const q of topic.topQueries ?? []) {
      if (q.count < 2 && topic.unresolvedSearches === 0) continue;
      const existing = queryMap.get(q.query.toLowerCase());
      if (existing) {
        existing.count += q.count;
      } else {
        queryMap.set(q.query.toLowerCase(), { query: q.query, count: q.count, terms: tokenize(q.query), topicKey: topic.key });
      }
    }
  }

  for (const [index, rawInterest] of (options.customInterests ?? []).entries()) {
    const interest = rawInterest.trim();
    if (!interest) continue;
    const terms = tokenize(interest);
    if (terms.length === 0) continue;
    const weight = 1.4;
    const rawVector: Record<string, number> = {};
    for (const term of terms) rawVector[term] = (rawVector[term] ?? 0) + 1;
    const vector = normalizeVector(rawVector);
    topicVectors.push({ key: `custom_${index}`, title: interest, weight, vector, confidence: 1, evidence: '你主动添加的兴趣关键词' });
    for (const [term, value] of Object.entries(vector)) {
      globalTerms[term] = (globalTerms[term] ?? 0) + value * weight;
    }
  }

  for (const signal of options.recommendationFeedback ?? []) {
    const text = `${signal.title} ${signal.summary ?? ''}`;
    const terms = tokenize(text);
    if (signal.feedback === 'up') {
      for (const term of terms) globalTerms[term] = (globalTerms[term] ?? 0) + 0.8;
      if (signal.sourceDomain) preferredDomains[signal.sourceDomain] = (preferredDomains[signal.sourceDomain] ?? 0) + 0.4;
    } else {
      for (const term of terms) negativeWeights[term] = (negativeWeights[term] ?? 0) + 0.8;
      if (signal.sourceDomain) preferredDomains[signal.sourceDomain] = (preferredDomains[signal.sourceDomain] ?? 0) - 0.2;
    }
  }

  for (const favorite of options.favorites ?? []) {
    for (const term of tokenize(`${favorite.title} ${favorite.summary ?? ''}`)) {
      globalTerms[term] = (globalTerms[term] ?? 0) + 1;
    }
    if (favorite.sourceDomain) {
      preferredDomains[favorite.sourceDomain] = (preferredDomains[favorite.sourceDomain] ?? 0) + 0.5;
    }
  }

  const topGlobal = Object.entries(globalTerms)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 120);
  const termWeights = normalizeVector(Object.fromEntries(topGlobal));

  topicVectors.sort((a, b) => b.weight - a.weight);
  const unresolvedQueries = Array.from(queryMap.values())
    .sort((a, b) => b.count - a.count || a.query.localeCompare(b.query))
    .slice(0, 8)
    .map(({ query, count, terms, topicKey }) => ({ query, count, terms, topicKey }));

  return { termWeights, negativeWeights, topicVectors: topicVectors.slice(0, 10), unresolvedQueries, preferredDomains };
}

export function cosineMatchProfile(vector: Record<string, number>, profile: InterestProfile): { score: number; topic?: TopicInterestVector } {
  let bestSim = cosineSimilarity(vector, profile.termWeights);
  let bestTopic: TopicInterestVector | undefined;
  for (const topic of profile.topicVectors) {
    const sim = cosineSimilarity(vector, topic.vector);
    if (sim > bestSim) {
      bestSim = sim;
      bestTopic = topic;
    }
  }
  return { score: bestSim, topic: bestTopic };
}
