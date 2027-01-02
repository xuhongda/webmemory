import type { InterestProfile } from './interestProfile';
import {
  interleaveByCategory,
  rerankStoredCandidates,
  resolvePerDomainCap,
  selectDiverseRecommendations,
  type RawCandidateItem,
} from './discoveryScoring';
import { interleaveFeed, resolveHotBudget } from './feedInterleave';
import { RANKING_PROFILE } from './rankingProfile';
import type { LocaleId } from './localeProfile';
import {
  computeProfileConfidence,
  resolveHotShare,
  type ProfileConfidenceStats,
} from './profileConfidence';

/**
 * 「为你发现」的组装管线：重排 → 过滤 → 分池 → 精选 → 掺热点 → 按站点轮转。
 *
 * 为什么要单独抽出来：这段逻辑原本长在 `DiscoveryService.getOverview` 里，
 * 靠一次数据库查询喂数据，所以想评测排序质量只能去起一个 Dexie 库。
 * 抽成纯函数后，真实产品与评测脚本跑的是**同一条管线**，
 * 参数改动也就有了可比较的基线（见 tests/rankingBaseline.test.ts）。
 */
export interface ComposeCandidate extends RawCandidateItem {
  score: number;
  relevance?: number;
  reasons: string[];
  matchedTopicTitle?: string;
  topicKey?: string;
  feedback?: 'up' | 'down';
}

export interface ComposeFeedOptions<T extends ComposeCandidate> {
  /** 库里的原始候选（尚未重排）。 */
  stored: T[];
  profile: InterestProfile;
  /**
   * 已读 URL 集合。调用方负责把「上次没读完」的本地候选从集合里剔除，
   * 否则它们会被自己的已读记录整批滤掉。
   */
  knownCanonicalUrls: Set<string>;
  blockedTopicKeys: ReadonlySet<string>;
  /**
   * 本次已经给过的条目：续页时把上一批整批排除，才能从"没露过面"的候选里继续挑，
   * 而不是把同一批重新排一遍又端上来。
   */
  excludeExternalIds?: ReadonlySet<string>;
  /** 题材家族权重（0.7–1.3），来自真实阅读反馈。 */
  familyAffinity?: Record<string, number>;
  /** 画像置信度的原料：近半年页面数、主题数、累计停留。 */
  history: ProfileConfidenceStats;
  now?: number;
  poolLimit?: number;
  /** 内容语言：决定分词、停用词与相关性门槛。 */
  locale?: LocaleId;
}

export interface ComposeFeedResult<T extends ComposeCandidate> {
  recommendations: T[];
  /** 已过滤掉点踩与屏蔽主题、可展示的候选，供统计口径使用。 */
  normalized: T[];
  confidence: number;
  hotShare: number;
  perDomainCap: number;
}

export function composeFeed<T extends ComposeCandidate>(
  options: ComposeFeedOptions<T>,
): ComposeFeedResult<T> {
  const now = options.now ?? Date.now();
  const poolLimit = options.poolLimit ?? RANKING_PROFILE.pool.limit;

  const reranked = rerankStoredCandidates(
    options.stored,
    options.profile,
    options.knownCanonicalUrls,
    now,
    options.familyAffinity ?? {},
    options.locale ?? 'zh-CN',
  );
  const normalized = reranked.filter(
    (item) =>
      item.feedback !== 'down' &&
      !(item.topicKey && options.blockedTopicKeys.has(item.topicKey)) &&
      !(options.excludeExternalIds?.has(item.externalId)),
  ) as T[];

  // 热点与主池分开池化：热点占比由画像置信度决定；若混在一起按分数排序，
  // 相关性会自然主导一切，配额就只剩一句声明。
  const mainCandidates = normalized.filter((item) => item.sourceType !== 'hot');
  const hotCandidates = normalized.filter((item) => item.sourceType === 'hot');

  // 单域名额度按可用域名数自动摊：源少时单源多给几条，源多时自动收紧。
  const domainCount = new Set(
    mainCandidates.map((item) => item.sourceDomain?.toLowerCase() ?? ''),
  ).size;
  const perDomainCap = resolvePerDomainCap(domainCount, poolLimit);

  const diverseMain = interleaveByCategory(
    selectDiverseRecommendations(
      mainCandidates,
      poolLimit,
      RANKING_PROFILE.mmr.feedLambda,
      perDomainCap,
    ),
    // 按“来源站点”轮转：不同站点代表不同题材，首屏就不会被同一家灌满。
    (item) => item.sourceDomain || item.sourceTitle || 'unknown',
  );

  const confidence = computeProfileConfidence(options.profile, options.history);
  const hotShare = resolveHotShare(confidence);
  // 主池按 batchSize 分批，每批掺 resolveHotBudget 条热点；池子必须按批次数足额准备，
  // 否则只准备 poolLimit × share 条，前几批就把热点用光、后半屏全是 RSS。
  const batchSize = RANKING_PROFILE.interleave.batchSize;
  const hotPerBatch = Math.max(1, resolveHotBudget(batchSize, hotShare));
  const hotBudget = Math.max(1, Math.ceil(poolLimit / batchSize) * hotPerBatch);
  const hotPick = selectDiverseRecommendations(
    hotCandidates,
    hotBudget,
    RANKING_PROFILE.mmr.feedLambda,
    RANKING_PROFILE.pool.hotPerDomain,
  );
  const recommendations = interleaveFeed(diverseMain, hotPick, hotShare, {
    platformOf: (item) => item.hotPlatform,
  });

  return { recommendations, normalized, confidence, hotShare, perDomainCap };
}
