import type { FeedbackValue, InsightCard, TopicStatus } from '../types';
import type { TopicAggregate } from './clustering';

export interface RecommendationInput {
  topics: TopicAggregate[];
  topicStatusByKey?: Map<string, TopicStatus>;
  feedbackByUrl?: Map<string, FeedbackValue>;
  dismissedTopicKeys?: Set<string>;
  rawRecordCount: number;
  canonicalPageCount: number;
  nonSearchCanonicalCount: number;
  now?: number;
}

function formatAgo(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} 小时前`;
  return `${Math.round(hours / 24)} 天前`;
}

function formatDuration(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} 秒`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} 分钟`;
  return `${(ms / 3_600_000).toFixed(1)} 小时`;
}

export function buildRecommendations(input: RecommendationInput): InsightCard[] {
  const now = input.now ?? Date.now();
  const cards: InsightCard[] = [];
  const isBlockedTopic = (topic: TopicAggregate) => {
    const status = input.topicStatusByKey?.get(topic.key) ?? 'active';
    return status !== 'active' || input.dismissedTopicKeys?.has(topic.key) || false;
  };
  const urlAllowed = (url: string) => input.feedbackByUrl?.get(url) !== 'down';
  const upBoost = (url: string) => (input.feedbackByUrl?.get(url) === 'up' ? 10 : 0);
  const nonSearchPages = (topic: TopicAggregate) => topic.pages.filter((p) => !p.isSearchPage && urlAllowed(p.url));

  // 1. Resume interrupted active research.
  const resumeCandidates = input.topics
    .filter((topic) => !isBlockedTopic(topic))
    .map((topic) => {
      const pages = nonSearchPages(topic);
      const ageMs = now - topic.lastActiveAt;
      if (pages.length === 0 || topic.uniqueUrlCount < 2 || ageMs > 7 * 86_400_000) return null;
      const dwellFactor = Math.min(30, topic.totalDwellMs / 60_000);
      const recencyFactor = Math.max(10, 50 - (ageMs / 3_600_000) * 1.5);
      const score = Math.round(recencyFactor + dwellFactor + Math.min(15, topic.uniqueUrlCount * 2) + pages.slice(0, 3).reduce((s, p) => s + upBoost(p.url), 0));
      return { topic, pages, ageMs, score };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .sort((a, b) => b.score - a.score);

  const resume = resumeCandidates[0];
  if (resume) {
    const t = resume.topic;
    cards.push({
      id: `resume_${t.key}`,
      type: 'resume',
      title: `继续研究：${t.title}`,
      description: `你在${formatAgo(resume.ageMs)}集中浏览了 ${t.uniqueUrlCount} 个相关网页${t.totalDwellMs > 30_000 ? `，累计停留 ${formatDuration(t.totalDwellMs)}` : ''}。`,
      reason: `推荐依据：同一主题页面在短时间内密集访问（主题热度 ${t.heatScore}），属于尚未明显收尾的研究线索。`,
      score: resume.score,
      topicKey: t.key,
      urls: resume.pages.slice(0, 3).map((p) => ({ url: p.url, title: p.title, domain: p.domain })),
      actionLabel: '继续上次进度',
      createdAt: now,
    });
  }

  // 2. Unresolved repeated searches.
  const unresolvedCandidates = input.topics
    .filter((topic) => !isBlockedTopic(topic) && topic.unresolvedSearches > 0 && topic.topQueries.length > 0)
    .map((topic) => {
      const pages = nonSearchPages(topic).sort((a, b) => b.valueScore - a.valueScore);
      return { topic, pages, score: Math.min(95, 50 + topic.unresolvedSearches * 10 + (pages[0]?.valueScore ?? 0) / 5) };
    })
    .filter((item) => item.topic.topQueries[0]!.count >= 2 && item.pages.length > 0)
    .sort((a, b) => b.score - a.score);

  const unresolved = unresolvedCandidates[0];
  if (unresolved) {
    const topQ = unresolved.topic.topQueries[0]!;
    cards.push({
      id: `unresolved_${unresolved.topic.key}`,
      type: 'unresolved',
      title: `未完成的检索意图：「${topQ.query}」`,
      description: `类似问题已检索 ${topQ.count} 次，围绕该意图累计出现 ${unresolved.topic.unresolvedSearches} 次重复搜索信号。以下是你访问过的非搜索页中价值分较高的线索：`,
      reason: '推荐依据：多次重复发起相近检索词通常意味着尚未找到满意答案，因此跳过搜索页直接推荐已落地的高价值页面。',
      score: Math.round(unresolved.score),
      topicKey: unresolved.topic.key,
      urls: unresolved.pages.slice(0, 3).map((p) => ({ url: p.url, title: p.title, domain: p.domain })),
      actionLabel: '直达候选结果',
      createdAt: now,
    });
  }

  // 3. Spaced repetition for high-value pages not visited recently.
  const reviewByTopic = input.topics
    .filter((topic) => !isBlockedTopic(topic))
    .map((topic) => {
      const stalePages = nonSearchPages(topic).filter((page) => {
        const age = now - page.lastVisitTime;
        return page.valueScore >= 45 && age >= 3 * 86_400_000 && age <= 90 * 86_400_000;
      });
      stalePages.sort((a, b) => {
        const scoreA = a.valueScore + upBoost(a.url) + Math.min(20, (now - a.lastVisitTime) / 86_400_000);
        const scoreB = b.valueScore + upBoost(b.url) + Math.min(20, (now - b.lastVisitTime) / 86_400_000);
        return scoreB - scoreA;
      });
      return { topic, stalePages };
    })
    .filter((item) => item.stalePages.length > 0)
    .sort((a, b) => b.stalePages[0]!.valueScore - a.stalePages[0]!.valueScore);

  const review = reviewByTopic[0];
  if (review) {
    const first = review.stalePages[0]!;
    const days = Math.round((now - first.lastVisitTime) / 86_400_000);
    cards.push({
      id: `review_${review.topic.key}`,
      type: 'review',
      title: `遗忘拾遗：${review.topic.title}`,
      description: `这组曾认真阅读的页面已 ${days} 天未访问（最高价值分 ${first.valueScore}），适合快速回顾核心结论。`,
      reason: `推荐依据：历史停留/回访质量较高（${first.valueReasons.join('、')}）且间隔超过 3 天，符合间隔重温窗口。`,
      score: first.valueScore,
      topicKey: review.topic.key,
      urls: review.stalePages.slice(0, 3).map((p) => ({ url: p.url, title: p.title, domain: p.domain })),
      actionLabel: '温故知新',
      createdAt: now,
    });
  }

  // 4. Noise convergence summary.
  if (input.rawRecordCount > input.nonSearchCanonicalCount || input.topics.length > 0) {
    const reduced = Math.max(0, input.rawRecordCount - input.canonicalPageCount);
    const ratio = input.rawRecordCount > 0 ? Math.round((1 - input.canonicalPageCount / input.rawRecordCount) * 100) : 0;
    const examples = input.topics
      .flatMap((t) => t.pages.filter((p) => !p.isSearchPage && urlAllowed(p.url)))
      .sort((a, b) => b.visitCount - a.visitCount || b.valueScore - a.valueScore)
      .filter((item, idx, arr) => arr.findIndex((x) => x.url === item.url) === idx)
      .slice(0, 3);
    cards.push({
      id: 'noise_convergence',
      type: 'noise',
      title: `重复与重合收敛：压缩 ${ratio}% 噪声`,
      description: `${input.rawRecordCount} 条原始历史可归并为 ${input.canonicalPageCount} 个去重网页、${input.topics.length} 个主题（已消除 ${reduced} 条重复 URL/跟踪参数记录，搜索页单独归入意图证据）。`,
      reason: '推荐依据：URL 规范化去除 utm/fbclid 等跟踪参数并合并同源路径，避免“看起来很满、实际重合”的流水账。',
      score: 35 + ratio,
      urls: examples.map((p) => ({ url: p.url, title: p.title, domain: p.domain })),
      actionLabel: '按主题查看历史',
      createdAt: now,
    });
  }

  return cards;
}
