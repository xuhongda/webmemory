import { describe, expect, it } from 'vitest';
import { scoreCandidates } from '../analysis/discoveryScoring';
import { RANKING_PROFILE, resolveGateThresholds } from '../analysis/rankingProfile';
import { LOCALE_PROFILES, type LocaleId } from '../analysis/localeProfile';
import type { InterestProfile } from '../analysis/interestProfile';
import type { RecommendationSourceType } from '../types';

/**
 * 相关性门槛校准。
 *
 * 门槛只在「入库」这一步生效（scoreCandidates），它决定「多少候选有资格进池」。
 * 上一版直接给英文拍了个 0.7，没有任何测量支撑。这里补上测量，方法是**等分位对照**：
 * 同一种「相关程度」的候选（字面全命中 / 只命中一个词 / 换个说法），
 * 在中英两种分词下算出的余弦不同，那就把英文门槛压到「同一批候选的通过率与中文持平」。
 *
 * 注意一个事实：字面零重叠但主题相关的内容，词袋模型本来就捞不到，
 * 门槛压到 0 也捞不到——这是模型边界，不是门槛能修的。
 */
const NOW = 1_767_225_600_000;

interface Seed {
  key: string;
  terms: string[];
  domains: string[];
  /** 同主题但换了说法的标题（字面不重叠），用来测「模型边界」而不是门槛。 */
  drift: string[];
  /** 只命中一个词、其余换说法的标题，用来测「部分重叠」。 */
  partial: string[];
}

const ZH_SEEDS: Seed[] = [
  {
    key: '向量检索', terms: ['向量', '检索', '索引', '召回'], domains: ['db.example.com', 'blog.example.com'],
    drift: ['近似最近邻的实现取舍', '高维数据的近邻查询怎么选', 'ANN 引擎的内存账'],
    partial: ['索引压缩与查询延迟', '本地检索服务的召回率复盘', '向量库的磁盘占用实测'],
  },
  {
    key: '本地推理', terms: ['推理', '量化', '显存', '部署'], domains: ['ai.example.com', 'llm.example.org'],
    drift: ['消费级显卡跑大模型的瓶颈', '低比特权重的精度损失', '把模型塞进 8G 显卡'],
    partial: ['推理速度与上下文长度', '量化后的效果对比', '显存不够时的分层加载'],
  },
  {
    key: '物理教学', terms: ['物理', '实验', '电路', '浮力'], domains: ['edu.example.com'],
    drift: ['初中课堂的探究式设计', '一节演示课的器材准备', '学生动手环节怎么组织'],
    partial: ['电路故障排查的教学顺序', '浮力单元的常见错误', '实验课的记录表设计'],
  },
  {
    key: '扩展开发', terms: ['扩展', '清单', '权限', '打包'], domains: ['dev.example.com'],
    drift: ['浏览器插件的上架流程', '注入脚本的生命周期', '插件体积怎么压下来'],
    partial: ['权限声明的最小集合', '清单文件的版本迁移', '打包产物的体积分析'],
  },
];

const EN_SEEDS: Seed[] = [
  {
    key: 'vector search', terms: ['vector', 'retrieval', 'index', 'recall'], domains: ['db.example.com', 'blog.example.com'],
    drift: ['approximate nearest neighbor tradeoffs', 'picking a high dimensional search engine', 'the memory bill of ANN systems'],
    partial: ['index compression and query latency', 'recall review for a local search service', 'disk usage of a vector store'],
  },
  {
    key: 'local inference', terms: ['inference', 'quantization', 'vram', 'serving'], domains: ['ai.example.com', 'llm.example.org'],
    drift: ['running large models on consumer gpus', 'accuracy loss from low bit weights', 'fitting a model into 8gb'],
    partial: ['inference speed versus context length', 'comparing quantized results', 'layered loading when memory runs out'],
  },
  {
    key: 'physics teaching', terms: ['physics', 'experiment', 'circuit', 'buoyancy'], domains: ['edu.example.com'],
    drift: ['inquiry based lessons in middle school', 'setting up a demonstration class', 'organizing hands on sessions'],
    partial: ['teaching order for circuit troubleshooting', 'common errors in the buoyancy unit', 'designing lab record sheets'],
  },
  {
    key: 'browser extension', terms: ['extension', 'manifest', 'permission', 'bundle'], domains: ['dev.example.com'],
    drift: ['shipping a browser plugin to the store', 'lifecycle of an injected script', 'shrinking plugin size'],
    partial: ['minimal set of permission declarations', 'manifest version migration', 'bundle size analysis'],
  },
];

const ZH_DECOY = ['球赛', '综艺', '菜谱', '旅行', '演唱会', '房价', '地铁'];
const EN_DECOY = ['playoff', 'celebrity', 'recipe', 'vacation', 'concert', 'housing', 'subway'];

function buildProfile(seeds: Seed[]): InterestProfile {
  const termWeights: Record<string, number> = {};
  const preferredDomains: Record<string, number> = {};
  const topicVectors = seeds.map((seed, index) => {
    const vector: Record<string, number> = {};
    seed.terms.forEach((term, termIndex) => {
      vector[term] = 1.5 * (1 - termIndex * 0.1);
      termWeights[term] = (termWeights[term] ?? 0) + 1.5;
    });
    seed.domains.forEach((domain) => {
      preferredDomains[domain] = 0.8;
    });
    return {
      key: `${seed.key}_${index}`,
      title: seed.key,
      weight: 1.5,
      vector,
      confidence: 0.75,
      evidence: '校准用画像',
    };
  });
  return { termWeights, negativeWeights: {}, topicVectors, unresolvedQueries: [], preferredDomains };
}

type Tier = 'full' | 'partial' | 'drift' | 'decoy';

interface Sample {
  url: string;
  title: string;
  summary: string;
  sourceDomain: string;
  sourceTitle: string;
  sourceType: RecommendationSourceType;
  publishedAt: number;
  tier: Tier;
}

function buildSamples(locale: LocaleId, seeds: Seed[]): Sample[] {
  const decoyTerms = locale === 'zh-CN' ? ZH_DECOY : EN_DECOY;
  const samples: Sample[] = [];
  let index = 0;
  const push = (title: string, domain: string, tier: Tier) => {
    samples.push({
      url: `https://${domain}/p/${index}`,
      title,
      summary: locale === 'zh-CN' ? `${title}，含实测记录与结论` : `${title}, with field notes and results`,
      sourceDomain: domain,
      sourceTitle: domain.split('.')[0]!,
      sourceType: index % 3 === 0 ? 'search' : 'rss',
      publishedAt: NOW - (index % 10) * 3_600_000,
      tier,
    });
    index += 1;
  };
  for (const seed of seeds) {
    for (let i = 0; i < 3; i += 1) {
      const term = seed.terms[i % seed.terms.length]!;
      const suffix = locale === 'zh-CN' ? ['实战复盘', '完整指南', '性能实测'][i]! : ['field notes', 'complete guide', 'benchmarks'][i]!;
      push(locale === 'zh-CN' ? `${term}${suffix}` : `${term} ${suffix}`, seed.domains[i % seed.domains.length]!, 'full');
    }
    push(seed.partial[0]!, seed.domains[0]!, 'partial');
    push(seed.partial[1]!, seed.domains[1 % seed.domains.length]!, 'partial');
    push(seed.drift[0]!, seed.domains[0]!, 'drift');
    push(seed.drift[1]!, seed.domains[1 % seed.domains.length]!, 'drift');
  }
  for (let i = 0; i < 14; i += 1) {
    const term = decoyTerms[i % decoyTerms.length]!;
    const suffix = locale === 'zh-CN' ? ['最新进展', '深度解读', '现场直击'][i % 3]! : ['latest update', 'deep dive', 'on the ground'][i % 3]!;
    push(locale === 'zh-CN' ? `${term}${suffix}` : `${term} ${suffix}`, i % 2 === 0 ? 'decoy.example.com' : 'misc.example.net', 'decoy');
  }
  return samples;
}

interface Row {
  scale: number;
  passed: number;
  byTier: Record<Tier, number>;
}

const SCALES = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];

function sweep(locale: LocaleId): Row[] {
  const seeds = locale === 'zh-CN' ? ZH_SEEDS : EN_SEEDS;
  const samples = buildSamples(locale, seeds);
  const profile = buildProfile(seeds);
  const base = resolveGateThresholds(locale);
  return SCALES.map((scale) => {
    const gate = {
      ...base,
      searchRelevance: base.searchRelevance * scale,
      defaultRelevance: base.defaultRelevance * scale,
      domainAffinityRelevance: base.domainAffinityRelevance * scale,
    };
    const scored = scoreCandidates(
      samples.map(({ tier: _tier, ...rest }) => ({ ...rest, externalId: `id_${rest.url}` })),
      profile,
      new Set<string>(),
      NOW,
      locale,
      gate,
    );
    const passedUrls = new Set(scored.map((item) => item.externalId.replace('id_', '')));
    const byTier = { full: 0, partial: 0, drift: 0, decoy: 0 } as Record<Tier, number>;
    for (const sample of samples) if (passedUrls.has(sample.url)) byTier[sample.tier] += 1;
    return { scale, passed: scored.length, byTier };
  });
}

function rate(rows: Row[], scale: number, tier: Tier, locale: LocaleId): number {
  const row = rows.find((item) => item.scale === scale)!;
  const total = buildSamples(locale, locale === 'zh-CN' ? ZH_SEEDS : EN_SEEDS).filter((s) => s.tier === tier).length;
  return Math.round((row.byTier[tier] / Math.max(1, total)) * 1000) / 1000;
}

const zhRows = sweep('zh-CN');
const enRows = sweep('en');

if (process.env.CALIBRATION_DEBUG === '1') {
  const table = (locale: LocaleId, rows: Row[]) =>
    rows.map((row) => ({
      scale: row.scale,
      passed: row.passed,
      full: rate(rows, row.scale, 'full', locale),
      partial: rate(rows, row.scale, 'partial', locale),
      drift: rate(rows, row.scale, 'drift', locale),
      decoy: rate(rows, row.scale, 'decoy', locale),
    }));
  console.log('zh-CN');
  console.table(table('zh-CN', zhRows));
  console.log('en');
  console.table(table('en', enRows));
}

describe('相关性门槛校准', () => {
  it('中文基线系数（1.0）下：字面命中的候选几乎全进，纯无关的几乎全不进', () => {
    expect(rate(zhRows, 1, 'full', 'zh-CN')).toBeGreaterThanOrEqual(0.8);
    expect(rate(zhRows, 1, 'decoy', 'zh-CN')).toBeLessThanOrEqual(0.3);
  });

  it('换说法但同主题的候选，门槛压到最低也捞不全——这是词袋模型的边界，不是门槛的锅', () => {
    expect(rate(zhRows, 0.3, 'drift', 'zh-CN')).toBeLessThanOrEqual(0.6);
    expect(rate(enRows, 0.3, 'drift', 'en')).toBeLessThanOrEqual(0.6);
  });

  it('负结果固化：门槛系数在 0.3–1.0 之间不改变进池条数，它不是调参杠杆', () => {
    // 之前给英文拍的 0.7 就建立在「门槛会挡掉相关候选」这个错误假设上。
    // 真正的关卡是总分下限（minScoreSearch/minScoreDefault）。若这条断言哪天失败，
    // 说明门槛开始起作用了（供给形态或打分权重变了），那时才需要重新校准，而不是悄悄改数字。
    for (const rows of [zhRows, enRows]) {
      expect(new Set(rows.map((row) => row.passed)).size).toBe(1);
    }
  });

  it('英文部分重叠候选的通过率不该比中文低出一档以上', () => {
    const zhPartial = rate(zhRows, 1, 'partial', 'zh-CN');
    const enPartial = rate(enRows, 1, 'partial', 'en');
    // 差 0.3 以内算同一档：分词与词形不同，要求相等没有意义；
    // 超出就说明该补词形归一（stemming），而不是继续压门槛。
    expect(enPartial).toBeGreaterThanOrEqual(zhPartial - 0.3);
    expect(LOCALE_PROFILES.en.relevanceGateScale).toBe(LOCALE_PROFILES['zh-CN'].relevanceGateScale);
  });

  it('门槛扫描不该把池子清空', () => {
    expect([...zhRows, ...enRows].every((row) => row.passed > 0)).toBe(true);
    expect(RANKING_PROFILE.scoring.gate.defaultRelevance).toBeGreaterThan(0);
  });
});
