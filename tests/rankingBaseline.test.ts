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
import type { LocaleId } from '../analysis/localeProfile';
import { resolveTopicFamily } from '../analysis/topicFamilies';
import type { RecommendationSourceType } from '../types';

/**
 * 排序基线：固定随机种子生成一套可复现的「像真的」数据，跑产品里那条一模一样的组装管线，
 * 把指标写进 tests/fixtures/ranking-baseline.json。
 *
 * 中英各一套，原因不是「英文用户也要好看」，而是**换语言会不会把池子滤空**这种灾难性失败
 * 只能靠基线发现：中文语料上定的门槛搬到英文，可能一条都过不去。
 *
 * 更新基线要显式动作（$env:UPDATE_RANKING_BASELINE=1），避免"跑一次就把回归写成新标准"。
 */
const BASELINE_PATH = fileURLToPath(new URL('./fixtures/ranking-baseline.json', import.meta.url));
const NOW = 1_767_225_600_000;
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

interface LocaleFixture {
  topics: TopicSeed[];
  decoy: { terms: string[]; domains: string[]; family: string };
  suffix: string[];
  hotSuffix: string[];
}

const ZH: LocaleFixture = {
  topics: [
    { key: 't_vector', title: '向量检索', terms: ['向量', '检索', '索引', '召回'], domains: ['db.example.com', 'blog.example.com'], family: '科技', weight: 1.6, confidence: 0.78 },
    { key: 't_llm', title: '本地大模型部署', terms: ['推理', '量化', '显存', '部署'], domains: ['ai.example.com', 'llm.example.org'], family: '科技', weight: 1.4, confidence: 0.72 },
    { key: 't_physics', title: '初中物理教学', terms: ['物理', '实验', '电路', '浮力'], domains: ['edu.example.com', 'teach.example.cn'], family: '教育', weight: 1.3, confidence: 0.7 },
    { key: 't_extension', title: '浏览器扩展开发', terms: ['扩展', '清单', '权限', '打包'], domains: ['dev.example.com', 'ext.example.net'], family: '科技', weight: 1.1, confidence: 0.66 },
    { key: 't_city', title: '城市与通勤', terms: ['高铁', '通勤', '房价', '气候'], domains: ['city.example.com'], family: '社会', weight: 1.0, confidence: 0.6 },
  ],
  decoy: { terms: ['球赛', '综艺', '菜谱', '旅行'], domains: ['decoy.example.com', 'misc.example.net'], family: '其他' },
  suffix: ['实战复盘', '最新进展', '完整指南', '一次讲清', '常见误区', '深度解读', '入门到进阶', '案例拆解', '原理与实现', '对比评测'],
  hotSuffix: ['冲上热议', '引发讨论', '刷屏背后', '为何突然火了', '评论区吵翻', '现场还原', '一文梳理', '关键细节', '后续来了', '最新回应'],
};

const EN: LocaleFixture = {
  topics: [
    { key: 't_vector', title: 'vector search', terms: ['vector', 'retrieval', 'index', 'recall'], domains: ['db.example.com', 'blog.example.com'], family: '科技', weight: 1.6, confidence: 0.78 },
    { key: 't_llm', title: 'local llm serving', terms: ['inference', 'quantization', 'vram', 'serving'], domains: ['ai.example.com', 'llm.example.org'], family: '科技', weight: 1.4, confidence: 0.72 },
    { key: 't_physics', title: 'physics teaching', terms: ['physics', 'experiment', 'circuit', 'buoyancy'], domains: ['edu.example.com', 'teach.example.cn'], family: '教育', weight: 1.3, confidence: 0.7 },
    { key: 't_extension', title: 'browser extensions', terms: ['extension', 'manifest', 'permission', 'bundle'], domains: ['dev.example.com', 'ext.example.net'], family: '科技', weight: 1.1, confidence: 0.66 },
    { key: 't_city', title: 'commute and cities', terms: ['commute', 'rent', 'climate', 'rail'], domains: ['city.example.com'], family: '社会', weight: 1.0, confidence: 0.6 },
  ],
  decoy: { terms: ['playoff', 'celebrity', 'recipe', 'vacation'], domains: ['decoy.example.com', 'misc.example.net'], family: '其他' },
  suffix: ['field notes', 'latest update', 'complete guide', 'explained simply', 'common mistakes', 'deep dive', 'from scratch', 'case study', 'how it works', 'hands-on review'],
  hotSuffix: ['trending now', 'sparking debate', 'why it blew up', 'what we know', 'officials respond', 'inside the story', 'a closer look', 'key details', 'here is what happened', 'latest reaction'],
};

const FIXTURES: Record<LocaleId, LocaleFixture> = { 'zh-CN': ZH, en: EN };

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function makeProfile(topics: TopicSeed[]): InterestProfile {
  const termWeights: Record<string, number> = {};
  const preferredDomains: Record<string, number> = {};
  const topicVectors = topics.map((topic) => {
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

function makeCandidate(
  seed: { terms: string[]; domain: string; family: string },
  index: number,
  sourceType: RecommendationSourceType,
  hotPlatform: 'zhihu' | 'weibo' | undefined,
  fixture: LocaleFixture,
  locale: LocaleId,
): ComposeCandidate {
  const term = seed.terms[index % seed.terms.length]!;
  const suffix = sourceType === 'hot'
    ? fixture.hotSuffix[index % fixture.hotSuffix.length]!
    : fixture.suffix[index % fixture.suffix.length]!;
  return {
    externalId: `id_${sourceType}_${index}`,
    url: `https://${seed.domain}/a/${sourceType}-${index}`,
    title: `${term} ${suffix}`,
    summary: `${term} · ${suffix}, with practical notes and data.`,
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
  name: 'cold' | 'established' | 'feedback';
  locale: LocaleId;
  profile: InterestProfile;
  candidates: ComposeCandidate[];
  /** 由活跃主题生成的候选 = 相关性地面真值（已排除被过滤掉的已读）。 */
  relevant: Set<string>;
  history: { pageCount: number; topicCount: number; dwellMs: number };
  knownUrls: Set<string>;
  visitedPaths: Set<string>;
  familyAffinity: Record<string, number>;
}

function buildScenario(locale: LocaleId, name: Scenario['name']): Scenario {
  const fixture = FIXTURES[locale];
  const random = mulberry32(20270102);
  const activeTopics = name === 'cold' ? fixture.topics.slice(0, 1) : fixture.topics;
  const profile = makeProfile(activeTopics);
  const isActiveDomain = (domain: string) => activeTopics.some((topic) => topic.domains.includes(domain));
  const seeds = [
    ...activeTopics.flatMap((topic) =>
      topic.domains.map((domain) => ({ terms: topic.terms, domain, family: topic.family })),
    ),
    { terms: fixture.decoy.terms, domain: fixture.decoy.domains[0]!, family: fixture.decoy.family },
    { terms: fixture.decoy.terms, domain: fixture.decoy.domains[1]!, family: fixture.decoy.family },
  ];
  // 「看起来相关但其实不是你的兴趣」的候选：库里分数不低，最容易骗过纯分数排序。
  const idleTopics = fixture.topics.filter((topic) => !activeTopics.includes(topic));
  const idleSeeds = idleTopics.flatMap((topic) =>
    topic.domains.map((domain) => ({ terms: topic.terms, domain, family: topic.family })),
  );

  const candidates: ComposeCandidate[] = [];
  const relevant = new Set<string>();
  const total = name === 'cold' ? 30 : 46;
  for (let i = 0; i < total; i += 1) {
    const useIdle = idleSeeds.length > 0 && random() < 0.3;
    const source = useIdle
      ? idleSeeds[Math.floor(random() * idleSeeds.length)]!
      : seeds[Math.floor(random() * seeds.length)]!;
    const roll = random();
    const sourceType: RecommendationSourceType = roll < 0.3 ? 'search' : roll < 0.45 ? 'local' : 'rss';
    const candidate = makeCandidate(source, i, sourceType, undefined, fixture, locale);
    candidates.push(useIdle ? { ...candidate, score: 78 + (i % 5) } : candidate);
    if (!useIdle && isActiveDomain(source.domain)) relevant.add(candidate.externalId);
  }
  for (let j = 0; j < 20; j += 1) {
    const seed = seeds[j % seeds.length]!;
    const rotated = {
      ...seed,
      terms: [...seed.terms.slice(j % seed.terms.length), ...seed.terms.slice(0, j % seed.terms.length)],
    };
    const candidate = makeCandidate(rotated, 100 + j, 'hot', j % 2 === 0 ? 'zhihu' : 'weibo', fixture, locale);
    candidates.push(candidate);
    if (isActiveDomain(seed.domain)) relevant.add(candidate.externalId);
  }

  // 已读：主池前若干条。冷启动场景假设用户刚装好，只有少量页面算看过。
  const visitedPaths = new Set<string>();
  const visitedUrls: string[] = [];
  const visitedCount = name === 'cold' ? 3 : 8;
  candidates.filter((item) => item.sourceType !== 'hot').slice(0, visitedCount).forEach((item) => {
    visitedUrls.push(item.url);
    visitedPaths.add(new URL(item.url).pathname);
    relevant.delete(item.externalId);
  });
  const knownUrls = new Set(
    visitedUrls.map((url) => {
      try {
        return canonicalizeUrl(url);
      } catch {
        return url;
      }
    }),
  );
  const history = name === 'cold'
    ? { pageCount: 3, topicCount: 1, dwellMs: 60_000 }
    : { pageCount: 140, topicCount: 4, dwellMs: 43_200_000 };
  const familyAffinity: Record<string, number> = name === 'feedback' ? { 科技: 1.25, 教育: 0.72 } : {};
  return { name, locale, profile, candidates, relevant, history, knownUrls, visitedPaths, familyAffinity };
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
  feedsBack: number;
}

function metricOf(scenario: Scenario): { metrics: ScenarioMetrics; educationInTop: number; hotShareQuota: number } {
  const result = composeFeed({
    stored: scenario.candidates,
    profile: scenario.profile,
    knownCanonicalUrls: scenario.knownUrls,
    blockedTopicKeys: new Set(),
    familyAffinity: scenario.familyAffinity,
    history: scenario.history,
    now: NOW,
    locale: scenario.locale,
  });
  const top = result.recommendations.slice(0, K);
  const ids = top.map((item) => item.externalId);
  const domainCounts = new Map<string, number>();
  top.forEach((item) => domainCounts.set(item.sourceDomain, (domainCounts.get(item.sourceDomain) ?? 0) + 1));
  const maxDomainShare = Math.max(0, ...domainCounts.values()) / Math.max(1, top.length);
  const metrics: ScenarioMetrics = {
    ndcg10: round(ndcgAtK(ids, scenario.relevant, 10)),
    precision5: round(precisionAtK(ids, scenario.relevant, 5)),
    coverage12: round(coverage(top, result.normalized)),
    diversity12: round(
      diversityScore(
        top.map((item) => buildTermVector({ title: `${item.title} ${item.summary}`, domain: '' }, scenario.locale)),
      ),
    ),
    repetition12: round(
      repetitionRate(top.map((item) => new URL(item.url).pathname), scenario.visitedPaths, K),
    ),
    hotShare12: round(top.filter((item) => item.sourceType === 'hot').length / Math.max(1, top.length)),
    maxDomainShare12: round(maxDomainShare),
    topFamilies: new Set(top.map((item) => item.family ?? '其他')).size,
    feedsBack: top.length,
  };
  return {
    metrics,
    educationInTop: top.filter((item) => item.family === '教育').length,
    hotShareQuota: resolveHotShare(result.confidence),
  };
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * 家族词典探针：每种语言各 11 条「一眼就该认出来」的标题。
 * 认不出来意味着这个语言的屏蔽（娱乐明星/情感生活）与题材反馈整体失效。
 */
const FAMILY_PROBES: Record<LocaleId, Array<{ title: string; family: string }>> = {
  'zh-CN': [
    { title: '大模型推理优化实践', family: 'AI与编程' },
    { title: '芯片产能回升', family: '科技数码' },
    { title: '教师编制政策调整', family: '教育学习' },
    { title: '量子计算再突破', family: '科学与研究' },
    { title: '创业公司融资遇冷', family: '商业职场' },
    { title: '高铁新线路开通', family: '社会民生' },
    { title: '疫苗新进展公布', family: '健康医疗' },
    { title: '博物馆新展开放', family: '文化历史' },
    { title: '篮球季后赛前瞻', family: '体育' },
    { title: '明星恋情曝光', family: '娱乐明星' },
    { title: '彩礼纠纷引热议', family: '情感生活' },
  ],
  en: [
    { title: 'OpenAI ships a new model', family: 'AI与编程' },
    { title: 'Apple gadget review roundup', family: '科技数码' },
    { title: 'Teachers push back on curriculum', family: '教育学习' },
    { title: 'NASA telescope spots a new world', family: '科学与研究' },
    { title: 'Startup funding dries up', family: '商业职场' },
    { title: 'City subway line delayed again', family: '社会民生' },
    { title: 'New vaccine gets approval', family: '健康医疗' },
    { title: 'Museum opens a new wing', family: '文化历史' },
    { title: 'NBA finals recap', family: '体育' },
    { title: 'Celebrity breakup sparks debate', family: '娱乐明星' },
    { title: 'Marriage counseling on the rise', family: '情感生活' },
  ],
};

function familyRecognition(locale: LocaleId): number {
  const probes = FAMILY_PROBES[locale];
  const hits = probes.filter((probe) => resolveTopicFamily(probe.title, undefined, locale) === probe.family).length;
  return hits / probes.length;
}

const scenarios = {
  'zh-CN': {
    cold: buildScenario('zh-CN', 'cold'),
    established: buildScenario('zh-CN', 'established'),
    feedback: buildScenario('zh-CN', 'feedback'),
  },
  en: {
    cold: buildScenario('en', 'cold'),
    established: buildScenario('en', 'established'),
    feedback: buildScenario('en', 'feedback'),
  },
};

const runs = {
  'zh-CN': {
    cold: metricOf(scenarios['zh-CN'].cold),
    established: metricOf(scenarios['zh-CN'].established),
    feedback: metricOf(scenarios['zh-CN'].feedback),
  },
  en: {
    cold: metricOf(scenarios.en.cold),
    established: metricOf(scenarios.en.established),
    feedback: metricOf(scenarios.en.feedback),
  },
};

describe('ranking baseline: 固定数据 + 固定参数 = 可比较的指标', () => {
  it('中文冷启动：热点占大头，但一屏不被热榜和单一站点吃掉', () => {
    const { metrics, hotShareQuota } = runs['zh-CN'].cold;
    expect(hotShareQuota).toBeCloseTo(RANKING_PROFILE.explore.shares.cold, 5);
    expect(metrics.hotShare12).toBeGreaterThanOrEqual(0.4);
    expect(metrics.hotShare12).toBeLessThanOrEqual(0.6);
    expect(metrics.maxDomainShare12).toBeLessThanOrEqual(0.5);
    expect(metrics.repetition12).toBe(0);
    expect(metrics.ndcg10).toBeGreaterThan(0.3);
    expect(metrics.feedsBack).toBe(K);
  });

  it('中文画像成立：热点退回探索位，首屏多站点多题材', () => {
    const { metrics, hotShareQuota } = runs['zh-CN'].established;
    expect(hotShareQuota).toBeCloseTo(RANKING_PROFILE.explore.shares.stable, 5);
    // 画像成立后热点占比 0.4：大平台热点回到一屏四成左右，给抖音/小红书等足够曝光。
    expect(metrics.hotShare12).toBeLessThanOrEqual(0.46);
    expect(metrics.hotShare12).toBeGreaterThanOrEqual(0.34);
    expect(metrics.maxDomainShare12).toBeLessThanOrEqual(0.5);
    expect(metrics.ndcg10).toBeGreaterThan(0.5);
    expect(metrics.precision5).toBeGreaterThan(0.6);
    expect(metrics.topFamilies).toBeGreaterThanOrEqual(3);
    expect(metrics.repetition12).toBe(0);
    expect(metrics.feedsBack).toBe(K);
  });

  it('题材降权会减少该题材的曝光', () => {
    expect(runs['zh-CN'].feedback.educationInTop).toBeLessThanOrEqual(runs['zh-CN'].established.educationInTop);
    expect(runs.en.feedback.educationInTop).toBeLessThanOrEqual(runs.en.established.educationInTop);
  });

  it('英文冷启动：不空池，热点占比照旧兑现', () => {
    const { metrics } = runs.en.cold;
    // 换英文最怕的两件事：门槛把池子滤空、分词切碎导致排序乱。
    expect(metrics.feedsBack).toBe(K);
    expect(metrics.hotShare12).toBeGreaterThanOrEqual(0.4);
    expect(metrics.hotShare12).toBeLessThanOrEqual(0.6);
    expect(metrics.repetition12).toBe(0);
    expect(metrics.ndcg10).toBeGreaterThan(0.3);
  });

  it('英文画像成立：排序仍明显优于随机，且站点不过度集中', () => {
    const { metrics } = runs.en.established;
    expect(metrics.feedsBack).toBe(K);
    expect(metrics.ndcg10).toBeGreaterThan(0.45);
    expect(metrics.precision5).toBeGreaterThan(0.4);
    expect(metrics.maxDomainShare12).toBeLessThanOrEqual(0.5);
    expect(metrics.topFamilies).toBeGreaterThanOrEqual(3);
    expect(metrics.repetition12).toBe(0);
  });

  it('两种语言的家族词典都认得自己的标题（否则屏蔽与反馈会失效）', () => {
    expect(familyRecognition('zh-CN')).toBeGreaterThanOrEqual(0.9);
    expect(familyRecognition('en')).toBeGreaterThanOrEqual(0.9);
  });

  it('指标与基线一致（调参后若指标变化，需确认这是有意的）', () => {
    const current = {
      'zh-CN': {
        cold: runs['zh-CN'].cold.metrics,
        established: runs['zh-CN'].established.metrics,
        feedback: runs['zh-CN'].feedback.metrics,
      },
      en: {
        cold: runs.en.cold.metrics,
        established: runs.en.established.metrics,
        feedback: runs.en.feedback.metrics,
      },
    };
    if (process.env.UPDATE_RANKING_BASELINE === '1') {
      mkdirSync(fileURLToPath(new URL('./fixtures', import.meta.url)), { recursive: true });
      writeFileSync(BASELINE_PATH, `${JSON.stringify(current, null, 2)}\n`, 'utf8');
      return;
    }
    const baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as typeof current;
    for (const locale of Object.keys(current) as Array<keyof typeof current>) {
      for (const key of Object.keys(current[locale]) as Array<'cold' | 'established' | 'feedback'>) {
        for (const [metric, value] of Object.entries(current[locale][key])) {
          const expected = (baseline[locale][key] as unknown as Record<string, number>)[metric]!;
          expect(Math.abs(value - expected), `${locale}.${key}.${metric}`).toBeLessThan(0.002);
        }
      }
    }
  });
});
