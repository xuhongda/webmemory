import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { composeFeed, type ComposeCandidate } from '../analysis/feedComposition';
import { canonicalizeUrl } from '../analysis/canonical';
import { buildTermVector } from '../analysis/textFeatures';
import { coverage, diversityScore, ndcgAtK, precisionAtK, repetitionRate } from '../analysis/rankingMetrics';
import { resolveHotShare } from '../analysis/profileConfidence';
import type { InterestProfile } from '../analysis/interestProfile';
import { RANKING_PROFILE } from '../analysis/rankingProfile';
import type { RecommendationSourceType } from '../types';

/**
 * 排序基线：用固定随机种子生成一套可复现的「像真的」数据，跑产品里那条一模一样的组装管线，
 * 把指标写进 tests/fixtures/ranking-baseline.json。
 *
 * 作用不是证明算法好，而是**让任何一次调参都有对照**：
 * 改完 RANKING_PROFILE 跑 `npm run eval`，指标掉了就知道这次改动付出了什么代价。
 * 更新基线要显式动作（$env:UPDATE_RANKING_BASELINE=1），避免"跑一次就把回归写成新标准"。
 */
const BASELINE_PATH = fileURLToPath(new URL('./fixtures/ranking-baseline.json', import.meta.url));
const NOW = 1_767_225_600_000; // 固定时间基准，避免「今天」影响新鲜度打分
const K = 12;

interface TopicSeed {
  key: string;
  title: string;
  terms: string[];
  domains: string[];
  family: string;
  weight: number;
  confidence: number;
}

const TOPICS: TopicSeed[] = [
  { key: 't_vector', title: '向量检索', terms: ['向量', '检索', '索引', '召回'], domains: ['db.example.com', 'blog.example.com'], family: '科技', weight: 1.6, confidence: 0.78 },
  { key: 't_llm', title: '本地大模型部署', terms: ['推理', '量化', '显存', '部署'], domains: ['ai.example.com', 'llm.example.org'], family: '科技', weight: 1.4, confidence: 0.72 },
  { key: 't_physics', title: '初中物理教学', terms: ['物理', '实验', '电路', '浮力'], domains: ['edu.example.com', 'teach.example.cn'], family: '教育', weight: 1.3, confidence: 0.7 },
  { key: 't_extension', title: '浏览器扩展开发', terms: ['扩展', '清单', '权限', '打包'], domains: ['dev.example.com', 'ext.example.net'], family: '科技', weight: 1.1, confidence: 0.66 },
  { key: 't_city', title: '城市与通勤', terms: ['高铁', '通勤', '房价', '气候'], domains: ['city.example.com'], family: '社会', weight: 1.0, confidence: 0.6 },
];

const DECOY = { terms: ['球赛', '综艺', '菜谱', '旅行'], domains: ['decoy.example.com', 'misc.example.net'], family: '其他' };
const SUFFIX = ['实战复盘', '最新进展', '完整指南', '一次讲清', '常见误区', '深度解读', '入门到进阶', '案例拆解', '原理与实现', '对比评测'];
/** 热榜标题自成一派：与订阅源标题不会撞车，避免测试里被标题去重误伤。 */
const HOT_SUFFIX = ['冲上热议', '引发讨论', '刷屏背后', '为何突然火了', '评论区吵翻', '现场还原', '一文梳理', '关键细节', '后续来了', '最新回应'];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function makeProfile(topicKeys: string[]): InterestProfile {
  const termWeights: Record<string, number> = {};
  const preferredDomains: Record<string, number> = {};
  const topicVectors = TOPICS.filter((topic) => topicKeys.includes(topic.key)).map((topic) => {
    const vector: Record<string, number> = {};
    topic.terms.forEach((term, index) => {
      const weight = topic.weight * (1 - index * 0.15);
      vector[term] = weight;
      termWeights[term] = (termWeights[term] ?? 0) + weight;
    });
    topic.domains.forEach((domain) => {
      preferredDomains[domain] = 0.8;
    });
    return {
      key: topic.key,
      title: topic.title,
      weight: topic.weight,
      vector,
      confidence: topic.confidence,
      evidence: '合成评测画像',
    };
  });
  return { termWeights, negativeWeights: {}, topicVectors, unresolvedQueries: [], preferredDomains };
}

/** 每个候选的来源都可追溯：relevance 的地面真值由「它由哪个主题生成」直接决定。 */
function makeCandidate(
  seed: { terms: string[]; domain: string; family: string },
  index: number,
  sourceType: RecommendationSourceType,
  hotPlatform: 'zhihu' | 'weibo' | undefined,
): ComposeCandidate {
  const term = seed.terms[index % seed.terms.length]!;
  const suffix = sourceType === 'hot' ? HOT_SUFFIX[index % HOT_SUFFIX.length]! : SUFFIX[index % SUFFIX.length]!;
  return {
    externalId: `id_${sourceType}_${index}`,
    url: `https://${seed.domain}/a/${sourceType}-${index}`,
    title: `${term}${suffix}`,
    summary: `${term} 的${suffix}，包含实践记录与数据。`,
    sourceTitle: seed.domain.split('.')[0]!,
    sourceDomain: seed.domain,
    publishedAt: NOW - (index % 20) * 3_600_000 - 3_600_000,
    sourceType,
    score: 60 + (index % 7),
    reasons: ['合成评测用例'],
    family: seed.family,
    ...(sourceType === 'hot' ? { hotPlatform, hotRank: 9 + (index % 20) } : {}),
  };
}

interface Scenario {
  name: string;
  profile: InterestProfile;
  candidates: ComposeCandidate[];
  history: { pageCount: number; topicCount: number; dwellMs: number };
  knownUrls: Set<string>;
  visitedPaths: Set<string>;
  familyAffinity: Record<string, number>;
}

function buildScenario(name: 'cold' | 'established' | 'feedback'): Scenario {
  const random = mulberry32(20270102);
  const activeTopics = name === 'cold' ? TOPICS.slice(0, 1) : TOPICS;
  const profile = makeProfile(activeTopics.map((topic) => topic.key));
  const seeds = [
    ...activeTopics.flatMap((topic) =>
      topic.domains.map((domain) => ({ terms: topic.terms, domain, family: topic.family })),
    ),
    { terms: DECOY.terms, domain: DECOY.domains[0]!, family: DECOY.family },
    { terms: DECOY.terms, domain: DECOY.domains[1]!, family: DECOY.family },
  ];
  // 「看起来相关但其实不是你的兴趣」的候选：库里分数不低，最容易骗过纯分数排序。
  const idleTopics = TOPICS.filter((topic) => !activeTopics.includes(topic));
  const idleSeeds = idleTopics.flatMap((topic) =>
    topic.domains.map((domain) => ({ terms: topic.terms, domain, family: topic.family })),
  );
  const candidates: ComposeCandidate[] = [];
  // 非热点候选：模拟订阅源 / 搜索 / 被动采集三种来源混在一起。
  const total = name === 'cold' ? 30 : 46;
  for (let i = 0; i < total; i += 1) {
    const useIdle = idleSeeds.length > 0 && random() < 0.3;
    const source = useIdle ? idleSeeds[Math.floor(random() * idleSeeds.length)]! : seeds[Math.floor(random() * seeds.length)]!;
    const roll = random();
    const sourceType: RecommendationSourceType = roll < 0.3 ? 'search' : roll < 0.45 ? 'local' : 'rss';
    const candidate = makeCandidate(source, i, sourceType, undefined);
    candidates.push(useIdle ? { ...candidate, score: 78 + (i % 5) } : candidate);
  }
  // 热点候选：两个平台各 10 条，对应产品里「每个平台取若干条中段」的供给量。
  for (let j = 0; j < 20; j += 1) {
    const seed = seeds[j % seeds.length]!;
    const rotated = { ...seed, terms: [...seed.terms.slice(j % seed.terms.length), ...seed.terms.slice(0, j % seed.terms.length)] };
    candidates.push(
      makeCandidate(rotated, 100 + j, 'hot', j % 2 === 0 ? 'zhihu' : 'weibo'),
    );
  }
  // 已读：主池前 8 条。冷启动场景假设用户刚装好，只有本地采集的页面算看过。
  const visitedPaths = new Set<string>();
  const visitedUrls: string[] = [];
  const visitedCount = name === 'cold' ? 3 : 8;
  candidates.filter((item) => item.sourceType !== 'hot').slice(0, visitedCount).forEach((item) => {
    visitedUrls.push(item.url);
    visitedPaths.add(new URL(item.url).pathname);
  });
  // 产品里传进来的是 canonicalizeUrl 之后的字符串，这里保持同一口径。
  const knownUrls = new Set(
    visitedUrls.map((url) => {
      try {
        return canonicalizeUrl(url);
      } catch {
        return url;
      }
    }),
  );
  const history =
    name === 'cold'
      ? { pageCount: 3, topicCount: 1, dwellMs: 60_000 }
      : { pageCount: 140, topicCount: 4, dwellMs: 43_200_000 };
  const familyAffinity: Record<string, number> = name === 'feedback' ? { 科技: 1.25, 教育: 0.72 } : {};
  return { name, profile, candidates, history, knownUrls, visitedPaths, familyAffinity };
}

interface ScenarioMetrics {
  ndcg10: number;
  precision5: number;
  coverage12: number;
  diversity12: number;
  repetition12: number;
  hotShare12: number;
  maxDomainShare12: number;
  topFamilies: number;
}

function metricOf(scenario: Scenario): { metrics: ScenarioMetrics; educationInTop: number; hotShareQuota: number } {
  const activeTerms = new Set(TOPICS.filter((topic) => scenario.history.pageCount > 3 || topic.key === 't_vector').flatMap((topic) => topic.terms));
  const relevant = new Set(
    scenario.candidates
      .filter((item) => activeTerms.has(item.title.slice(0, 2)) || activeTerms.has(item.title.slice(0, 3)))
      .map((item) => item.externalId),
  );
  const result = composeFeed({
    stored: scenario.candidates,
    profile: scenario.profile,
    // 这里模拟 canonicalizeUrl 之后的结果：用路径尾段做稳定键。
    knownCanonicalUrls: scenario.knownUrls,
    blockedTopicKeys: new Set(),
    familyAffinity: scenario.familyAffinity,
    history: scenario.history,
    now: NOW,
  });
  const top = result.recommendations.slice(0, K);
  const ids = top.map((item) => item.externalId);
  const domainCounts = new Map<string, number>();
  top.forEach((item) => domainCounts.set(item.sourceDomain, (domainCounts.get(item.sourceDomain) ?? 0) + 1));
  const maxDomainShare = Math.max(0, ...domainCounts.values()) / Math.max(1, top.length);
  const metrics: ScenarioMetrics = {
    ndcg10: round(ndcgAtK(ids, relevant, 10)),
    precision5: round(precisionAtK(ids, relevant, 5)),
    coverage12: round(coverage(top, result.normalized)),
    diversity12: round(
      diversityScore(
        top.map((item) => buildTermVector({ title: `${item.title} ${item.summary}`, domain: '' })),
      ),
    ),
    repetition12: round(
      repetitionRate(
        top.map((item) => new URL(item.url).pathname),
        scenario.knownUrls,
        K,
      ),
    ),
    hotShare12: round(top.filter((item) => item.sourceType === 'hot').length / Math.max(1, top.length)),
    maxDomainShare12: round(maxDomainShare),
    topFamilies: new Set(top.map((item) => item.family ?? '其他')).size,
  };
  return {
    metrics,
    educationInTop: top.filter((item) => item.family === '教育').length,
    hotShareQuota: resolveHotShare(result.confidence),
  };
}

function buildVector(title: string, summary: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const char of `${title}${summary}`) counts[char] = (counts[char] ?? 0) + 1;
  return counts;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

const scenarios = {
  cold: buildScenario('cold'),
  established: buildScenario('established'),
  feedback: buildScenario('feedback'),
};

const results = {
  cold: metricOf(scenarios.cold),
  established: metricOf(scenarios.established),
  feedback: metricOf(scenarios.feedback),
};

describe('ranking baseline: 固定数据 + 固定参数 = 可比较的指标', () => {
  it('冷启动期热点要占到大头，但不能整屏都是热榜搬运', () => {
    const { metrics, hotShareQuota } = results.cold;
    expect(hotShareQuota).toBeCloseTo(RANKING_PROFILE.explore.shares.cold, 5);
    expect(metrics.hotShare12).toBeGreaterThanOrEqual(0.4);
    expect(metrics.hotShare12).toBeLessThanOrEqual(0.6);
    expect(metrics.maxDomainShare12).toBeLessThanOrEqual(0.5);
    expect(metrics.repetition12).toBe(0);
    expect(metrics.ndcg10).toBeGreaterThan(0.3);
  });

  it('画像成立后热点退回探索位，同时首屏仍要多站点、多题材', () => {
    const { metrics, hotShareQuota } = results.established;
    expect(hotShareQuota).toBeCloseTo(RANKING_PROFILE.explore.shares.stable, 5);
    expect(metrics.hotShare12).toBeLessThanOrEqual(0.25);
    expect(metrics.maxDomainShare12).toBeLessThanOrEqual(0.5);
    expect(metrics.ndcg10).toBeGreaterThan(0.5);
    expect(metrics.precision5).toBeGreaterThan(0.6);
    expect(metrics.topFamilies).toBeGreaterThanOrEqual(3);
    expect(metrics.repetition12).toBe(0);
  });

  it('题材降权真的会减少该题材的曝光', () => {
    expect(results.feedback.educationInTop).toBeLessThanOrEqual(results.established.educationInTop);
  });

  it('指标与基线一致（调参后若指标变化，需确认这是有意的）', () => {
    const update = process.env.UPDATE_RANKING_BASELINE === '1';
    const current = {
      cold: results.cold.metrics,
      established: results.established.metrics,
      feedback: results.feedback.metrics,
    };
    if (update) {
      mkdirSync(fileURLToPath(new URL('./fixtures', import.meta.url)), { recursive: true });
      writeFileSync(BASELINE_PATH, `${JSON.stringify(current, null, 2)}\n`, 'utf8');
      return;
    }
    const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as typeof current;
    for (const key of Object.keys(current) as Array<keyof typeof current>) {
      for (const [metric, value] of Object.entries(current[key])) {
        expect(
          Math.abs(value - (baseline[key] as unknown as Record<string, number>)[metric]!),
          `${key}.${metric}`,
        ).toBeLessThan(0.002);
      }
    }
  });
});
