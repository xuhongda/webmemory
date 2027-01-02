import type { HotPlatformId, RecommendationSourceType } from '../types';
import type { ScoredCandidate } from '../analysis/discoveryScoring';
import { scoreTextRelevance } from '../analysis/discoveryScoring';
import type { InterestProfile } from '../analysis/interestProfile';
import { fetchHotList, HOT_PLATFORM_LABELS, type RawHotItem } from '../collectors/hotFeed';
import { pickHotMidRange, type HotCandidate } from '../analysis/hotSelection';
import {
  computeProfileConfidence,
  resolveHotShare,
  type ProfileConfidenceStats,
} from '../analysis/profileConfidence';
import type { SettingsRepository } from '../database/settingsRepository';
import { getDomainFromUrl } from '../utils/url';

/**
 * 热榜候选服务：取数 → 缓存 → 停用 → 挑中段 → 打分。
 * 全链路可失败：任何一个平台挂掉都只是「这批少一类内容」，不影响 RDF/搜索主池。
 */
const SNAPSHOT_TTL_MS = 30 * 60_000;
const FAILURE_COOLDOWN_MS = 24 * 3_600_000;
const FAILURE_THRESHOLD = 3;
const PER_PLATFORM_LIMIT = 12;

const SNAPSHOT_KEY = (platform: HotPlatformId) => `hotSnapshotV1:${platform}`;
const FAILURE_KEY = (platform: HotPlatformId) => `hotFailureV1:${platform}`;

interface HotSnapshot {
  items: RawHotItem[];
  fetchedAt: number;
}

interface HotFailureState {
  count: number;
  disabledUntil: number;
  lastError?: string;
}

export interface HotCollectResult {
  candidates: ScoredCandidate[];
  confidence: number;
  share: number;
  /** 平台级别的失败说明，只用于日志与调试，界面不展示。 */
  notes: string[];
}

/**
 * 目标准则只有一条：点开之后用户能看到东西。
 * 知乎、微博给的是榜单话题，B站给的是作品（带封面／UP主），小红书给的是发现页首屏笔记，
 * 抖音给的只是话题词——所以抖音的文案必须说清「点开后在站内看」，不能装成一条已备好的内容。
 */
const PLATFORMS: HotPlatformId[] = ['zhihu', 'weibo', 'bilibili', 'xiaohongshu', 'douyin'];

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function hotReason(platform: HotPlatformId, relevance: number, confidence: number): string {
  const name = HOT_PLATFORM_LABELS[platform];
  // 抖音只有话题词、没有作品，卡片必须提前说明「点开是在站内自己挑」。
  if (platform === 'douyin') return `${name}上正在被讨论的话题，点开后在站内自己挑`;
  const kind = platform === 'bilibili' ? '视频' : platform === 'xiaohongshu' ? '笔记' : '话题';
  if (relevance >= 0.12) return `${name}热门里跟你最近关注的方向接近的${kind}`;
  if (confidence < 0.25) return `${name}上很多人正在看的${kind}，先看看合不合口味`;
  return `${name}热门里的${kind}，方向和你略有交集`;
}

export class HotSourceService {
  constructor(private readonly settings: SettingsRepository) {}

  private async fetchWithCache(platform: HotPlatformId): Promise<{ items: RawHotItem[]; note?: string }> {
    const now = Date.now();
    const failure = await this.settings.getValue<HotFailureState>(FAILURE_KEY(platform), {
      count: 0,
      disabledUntil: 0,
    });
    if (failure.disabledUntil > now) return { items: [] };

    const snapshot = await this.settings.getValue<HotSnapshot | null>(SNAPSHOT_KEY(platform), null);
    if (snapshot && now - snapshot.fetchedAt < SNAPSHOT_TTL_MS && snapshot.items.length > 0) {
      return { items: snapshot.items };
    }

    try {
      const items = await fetchHotList(platform, { limit: 50 });
      await this.settings.setValue<HotSnapshot>(SNAPSHOT_KEY(platform), { items, fetchedAt: now });
      if (failure.count > 0) {
        await this.settings.setValue<HotFailureState>(FAILURE_KEY(platform), { count: 0, disabledUntil: 0 });
      }
      return { items };
    } catch (error) {
      const count = failure.count + 1;
      const disabledUntil = count >= FAILURE_THRESHOLD ? now + FAILURE_COOLDOWN_MS : 0;
      await this.settings.setValue<HotFailureState>(FAILURE_KEY(platform), {
        count,
        disabledUntil,
        lastError: error instanceof Error ? error.message.slice(0, 160) : 'unknown',
      });
      return { items: [], note: `${platform} 取数失败（第 ${count} 次）` };
    }
  }

  private toScored(
    item: HotCandidate,
    profile: InterestProfile,
    confidence: number,
    now: number,
  ): ScoredCandidate {
    const relevance = Math.max(0, Math.min(1, scoreTextRelevance(item.title, '', profile)));
    // 热点的基础分只做「新鲜 + 相关性」两件事：不叠加榜单名次，也不给热度值。
    const coldBoost = confidence < 0.25 ? 10 : 0;
    const score = clampScore(relevance * 80 + 12 + coldBoost);
    return {
      externalId: item.externalId,
      url: item.url,
      title: item.title,
      summary: item.summary ?? (item.author ? `${HOT_PLATFORM_LABELS[item.platform]} · ${item.author}` : ''),
      sourceTitle: HOT_PLATFORM_LABELS[item.platform],
      sourceDomain: getDomainFromUrl(item.url),
      publishedAt: now,
      sourceType: 'hot' as RecommendationSourceType,
      score,
      relevance: Math.round(relevance * 100),
      reasons: [hotReason(item.platform, relevance, confidence)],
      hotPlatform: item.platform,
      hotRank: item.rank,
      family: item.family,
      ...(item.coverUrl ? { imageUrl: item.coverUrl } : {}),
    };
  }

  /**
   * 返回可直接掺进信息流的热点候选（已按置信度定门槛、按家族打散）。
   * 冷启动期允许「广谱但相关性一般」的话题进来，这是用户明确要求的效果：
   * 用户不知道自己要什么时，热榜本身就是发现。
   */
  async collect(
    profile: InterestProfile,
    stats: ProfileConfidenceStats,
  ): Promise<HotCollectResult> {
    const confidence = computeProfileConfidence(profile, stats);
    const share = resolveHotShare(confidence);
    const now = Date.now();
    const notes: string[] = [];
    const byPlatform = await Promise.all(
      PLATFORMS.map(async (platform) => {
        const { items, note } = await this.fetchWithCache(platform);
        if (note) notes.push(note);
        if (items.length === 0) return [] as ScoredCandidate[];
        const hot: HotCandidate[] = items.map((item) => ({
          platform: item.platform,
          externalId: item.externalId,
          url: item.url,
          title: item.title,
          rank: item.rank,
          crawledAt: now,
          ...(item.coverUrl ? { coverUrl: item.coverUrl } : {}),
          ...(item.summary ? { summary: item.summary } : {}),
          ...(item.author ? { author: item.author } : {}),
        }));
        const picked = pickHotMidRange(hot, {
          limit: PER_PLATFORM_LIMIT,
          confidence,
          now,
          relevanceOf: (candidate) => scoreTextRelevance(candidate.title, '', profile),
        });
        return picked.map((candidate) => this.toScored(candidate, profile, confidence, now));
      }),
    );
    const candidates = byPlatform.flat().sort((a, b) => (a.hotRank ?? 0) - (b.hotRank ?? 0));
    return { candidates, confidence, share, notes };
  }
}
