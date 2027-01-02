/**
 * 排序与配比的全部可调参数集中在这里，代码里不再出现散落的魔法数。
 *
 * 为什么要有这个文件：算法是这个产品的灵魂，参数就是它的旋钮。
 * 旋钮散在各处时，每次调参都等于一次小重构，也无法做「改一个参数、跑一遍评测、看指标变化」。
 * 现在的约定是：**任何影响排序结果的数值只能写在这里**，业务代码只允许引用。
 *
 * 改动流程（见 docs/ranking-changelog.md）：
 * 1. 改这里的值；2. 跑 `npm run eval` 看基线指标；3. 在 changelog 记一行「改了什么、为什么、指标怎么变」。
 */
import { LOCALE_PROFILES, type LocaleId } from './localeProfile';

export const RANKING_PROFILE = {
  /** 单条候选的绝对打分（0–100）。 */
  scoring: {
    relevanceWeight: 80,
    freshnessMax: 12,
    freshnessDecayDays: 10,
    freshnessUnknown: 3,
    domainAffinityWeight: 2.5,
    domainAffinityCap: 6,
    searchBonus: 8,
    /** 负反馈惩罚：按词权重累计，逐项封顶后整体放大再封顶。 */
    negative: { perTermCap: 0.5, factor: 0.2, scale: 60, cap: 45 },
    /** 「你最近在找 X」的意图加成。 */
    intent: { ratio: 0.6, weight: 14, queryCountCap: 4, cap: 18, gate: 9 },
    /** 入库门槛：相关性不够就别进池，宁可少也不要凑数。 */
    gate: {
      searchRelevance: 0.06,
      defaultRelevance: 0.14,
      domainAffinity: 2.5,
      domainAffinityRelevance: 0.08,
      minScoreSearch: 10,
      minScoreDefault: 20,
    },
    /** 画像为空时的兜底补位（只有一条精准结果都没有才启用）。 */
    fallback: {
      maxPenalty: 12,
      scoreCap: 72,
      base: 36,
      domainBonusCap: 8,
      relevanceBonusCap: 8,
      searchBonus: 6,
      minScore: 20,
    },
    /** 标题近似去重阈值与最短标题长度。 */
    dedupe: { nearDuplicate: 0.68, minTitleLength: 6, maxTitleLength: 200 },
    /** 入库分与实时画像分的混合比例（重排时用）。 */
    rerank: { storedWeight: 0.55, liveWeight: 0.45, noProfilePenalty: 0.5, feedbackUp: 12 },
    /** 命中主题用于生成解释文案所需的最低相关性。 */
    reason: { topicRelevance: 0.12, domainRelevance: 0.08 },
  },

  /** MMR 多样性：lambda 越大越看分数，越小越看差异。 */
  mmr: {
    /** 通用默认值（评测与单测口径）。 */
    lambda: 0.72,
    /** 信息流实际取值：比默认更看分数，靠下面的站点配额来兜住多样性。 */
    feedLambda: 0.78,
    /** 精选候选的单域名默认额度。 */
    perDomain: 3,
  },

  /** 候选池规模与站点配额。 */
  pool: {
    limit: 60,
    perDomainBase: 4,
    perDomainCeil: 12,
    /** 热点候选在池内按单平台域名收口的额度（防单平台刷爆热点配额）。 */
    hotPerDomain: 12,
  },

  /** 时效口径。 */
  freshness: { freshWindowHours: 48 },
  history: { knownWindowDays: 180, recentScanCap: 30_000 },

  /**
   * 探索臂：热点占比随画像置信度衰减。
   * 冷启动期用户自己也不知道兴趣是什么，此时让热点占大头才是真的「发现」。
   */
  explore: {
    saturation: { pageCount: 4, termCount: 200, dwellMinutes: 3 },
    weights: { page: 0.35, topic: 0.25, term: 0.25, dwell: 0.15 },
    thresholds: { cold: 0.25, warm: 0.5 },
    /**
     * 画像成立后热点仍占四成：用户反馈稳定阶段抖音/小红书热点不到一屏 1/5、满屏 RSS，
     * 热点正是帮用户「发现自己不知道想看什么」的出口，不能退化成纯兴趣回音壁。
     */
    shares: { cold: 0.5, warm: 0.45, stable: 0.4, floor: 0.2, ceil: 0.6 },
  },

  /** 热榜取数与筛选。 */
  hot: {
    /**
     * 不再整批切掉榜单前 8 名：用户点名要看「大家真正在看的」，把最火的整批藏起来
     * 等于替用户做了一遍决定。改为给头部设「每平台配额」，热度最高的几条可以进，
     * 但不会一屏全是全网同一份榜单。
     */
    headCut: 0,
    /** 名次 ≤ 该值视为公共头部。 */
    headTopRank: 8,
    /** 单平台每次入池的候选里，公共头部允许占的名额（防极端刷屏，不砍热门主力）。 */
    headTopPerPlatform: 6,
    maxAgeHours: 36,
    /** 每个平台热榜进入候选池的条数：12 → 24，抖音/小红书不再只剩几条可选。 */
    perPlatformLimit: 24,
    requestLimit: 50,
    timeoutMs: 8_000,
    snapshotTtlMinutes: 30,
    failureThreshold: 3,
    cooldownHours: 24,
    /**
     * 相关性门槛默认 0：不拿画像把热榜筛成 RSS。用户恰恰要靠热榜看到「自己没想到的」，
     * 相关性只参与排序先后，不再淘汰话题；题材过滤交给用户点踩与屏蔽主题。
     */
    gateEstablished: 0,
    gatePartial: 0,
    /** 冷启动给热点的基础分补偿。 */
    coldBoost: 8,
    /** 热点基础分与打分权重：避免短话题词因文本短、字面相关性低而输给长标题 RSS。 */
    baseScore: 52,
    relevanceWeight: 38,
    rankBonusMax: 22,
    rankBonusSpan: 25,
    /** 每个已识别题材家族最多取几条；「其他」未归类桶不受此上限限制。 */
    familyRounds: 6,
    /** 榜单标题去重所需的最短长度（标题太短时去重会误杀）。 */
    minTitleKeyLength: 4,
  },

  /** 掺入节奏：一批多少条、单平台最多占这批热点额度的多少、单平台保底名额。 */
  interleave: { batchSize: 12, platformCapRatio: 0.5, minPlatformCap: 2 },

  /** 有效消费判定与题材亲和度。 */
  consumption: {
    deepDwellMs: 20_000,
    deepScrollRatio: 0.7,
    shallowDwellMs: 5_000,
    shallowScrollRatio: 0.2,
    deepStep: 1.08,
    shallowStep: 0.85,
    ttlDays: 7,
    min: 0.7,
    max: 1.3,
  },

  /** 本地采集（被动 og 捕获）与「上次没读完」候选。 */
  local: {
    candidateLimit: 12,
    candidateWindowDays: 14,
    scanLimit: 200,
    /** 停留超过这个时长就算读完了，不再当作续读候选。 */
    reReadDwellCapMs: 20_000,
    baseScore: 38,
    relevanceWeight: 40,
  },
  exposure: {
    dailyCap: 300,
    minIntervalMs: 1_500,
    revisitWindowDays: 30,
    loginWallRetryDays: 7,
    retentionDays: 90,
    summaryMaxChars: 120,
    titleMaxChars: 120,
    timeoutMs: 8_000,
    maxBytes: 800_000,
  },
} as const;

export type RankingProfile = typeof RANKING_PROFILE;

/** 相关性门槛：按语言做线性缩放，其余打分权重跨语言共用（它们只作用于相对量）。 */
export interface GateThresholds {
  searchRelevance: number;
  defaultRelevance: number;
  domainAffinity: number;
  domainAffinityRelevance: number;
  minScoreSearch: number;
  minScoreDefault: number;
}

export function resolveGateThresholds(locale: LocaleId = 'zh-CN'): GateThresholds {
  const gate = RANKING_PROFILE.scoring.gate;
  const scale = LOCALE_PROFILES[locale].relevanceGateScale;
  return {
    searchRelevance: gate.searchRelevance * scale,
    defaultRelevance: gate.defaultRelevance * scale,
    domainAffinity: gate.domainAffinity,
    domainAffinityRelevance: gate.domainAffinityRelevance * scale,
    minScoreSearch: gate.minScoreSearch,
    minScoreDefault: gate.minScoreDefault,
  };
}
