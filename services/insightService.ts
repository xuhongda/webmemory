import type {
  ActivityBrief,
  DashboardInsightData,
  DigestMetrics,
  DigestRecord,
  FeedbackValue,
  ImportMode,
  InsightTopicBackupMeta,
  InsightsBackup,
  TopicBundle,
  TopicPageRecord,
  TopicRecord,
  TopicStatus,
} from '../types';
import { InsightRepository } from '../database/insightRepository';
import { SettingsRepository } from '../database/settingsRepository';
import { database, type WebMemoryDatabase } from '../database/db';
import { analyzeHistory, localDayKey, type ClusterPageDraft, type TopicAggregate } from '../analysis/clustering';
import { cosineSimilarity } from '../analysis/textFeatures';
import { buildRecommendations } from '../analysis/recommendations';
import { buildDigestSummary } from '../analysis/digest';
import { buildActivityBrief } from '../analysis/activityBrief';
import { canonicalizeUrl } from '../analysis/canonical';
import { HistoryRepository } from '../database/historyRepository';
import { notifyDataChanged } from '../utils/events';

const WINDOW_DAYS = 180;
const MAX_WINDOW_RECORDS = 30_000;
const CACHE_TTL_MS = 10 * 60_000;
const AUTO_REBUILD_INTERVAL_MS = 15 * 60_000;
const PENDING_TOPIC_META_KEY = 'insightTopicMetaBackup';

function bundleToAggregate(bundle: TopicBundle): TopicAggregate {
  const pages: ClusterPageDraft[] = bundle.pages.map((p: TopicPageRecord) => ({
    url: p.url,
    canonicalUrl: p.canonicalUrl,
    title: p.title,
    domain: p.domain,
    similarity: p.similarity,
    valueScore: p.valueScore,
    valueReasons: p.valueReasons,
    dwellMs: p.dwellMs,
    visitCount: p.visitCount,
    lastVisitTime: p.lastVisitTime,
    searchQueries: p.searchQueries,
    isKeyPage: p.isKeyPage,
    isSearchPage: p.isSearchPage,
  }));
  const t = bundle.topic;
  return {
    key: t.key,
    title: t.title,
    keywords: t.keywords,
    centroid: t.centroid,
    pageCount: t.pageCount,
    uniqueUrlCount: t.uniqueUrlCount,
    totalDwellMs: t.totalDwellMs,
    firstActiveAt: t.firstActiveAt,
    lastActiveAt: t.lastActiveAt,
    unresolvedSearches: t.unresolvedSearches,
    topQueries: t.topQueries ?? [],
    heatScore: t.heatScore,
    pages,
  };
}

export class InsightService {
  readonly repository: InsightRepository;
  private readonly historyRepository: HistoryRepository;
  private readonly settingsRepository: SettingsRepository;
  private rebuildInFlight: Promise<DashboardInsightData> | null = null;

  constructor(
    private readonly db: WebMemoryDatabase = database,
  ) {
    this.repository = new InsightRepository(db);
    this.historyRepository = new HistoryRepository(db);
    this.settingsRepository = new SettingsRepository(db);
  }

  private periodKey(now = Date.now()): string {
    return localDayKey(now);
  }

  async getDashboardData(forceRebuild = false): Promise<DashboardInsightData> {
    if (!forceRebuild) {
      const now = Date.now();
      const periodKey = this.periodKey(now);
      const digest = await this.repository.getDigest('daily', periodKey);
      if (digest && now - digest.createdAt < CACHE_TTL_MS) {
        const latest = await this.historyRepository.query({ limit: 1, sortBy: 'lastVisitTime', sortDirection: 'desc' });
        const newestTime = latest.items[0]?.lastVisitTime ?? 0;
        const hasNewData = newestTime > digest.createdAt;
        if (!hasNewData) return this.buildCachedData(digest, false);
      }
    }
    if (!this.rebuildInFlight) {
      this.rebuildInFlight = this.rebuild()
        .finally(() => {
          this.rebuildInFlight = null;
        });
    }
    return this.rebuildInFlight;
  }

  async getTopicBundles(): Promise<TopicBundle[]> {
    // 若已有重建任务在跑，先等待其提交事务，避免读到重建中途的空快照。
    if (this.rebuildInFlight) await this.rebuildInFlight.catch(() => undefined);
    const bundles = await this.repository.listBundles(true);
    const digest = await this.repository.getDigest('daily', this.periodKey());
    const latest = await this.historyRepository.query({ limit: 1, sortBy: 'lastVisitTime', sortDirection: 'desc' });
    const newestTime = latest.items[0]?.lastVisitTime ?? 0;
    if (latest.total > 0 && (!digest || newestTime > digest.createdAt)) {
      await this.getDashboardData(false);
      return this.repository.listBundles(true);
    }
    return bundles;
  }

  async getTopicBundle(topicId: number): Promise<TopicBundle | null> {
    const topic = await this.repository.getTopicById(topicId);
    if (!topic) return null;
    const pages = await this.repository.listPagesByTopic(topicId);
    return { topic, pages };
  }

  async rebuild(): Promise<DashboardInsightData> {
    const now = Date.now();
    const periodKey = this.periodKey(now);
    const since = now - WINDOW_DAYS * 86_400_000;
    const records = await this.historyRepository.getRecentSince(since, MAX_WINDOW_RECORDS);
    const analysis = analyzeHistory(records, now);

    const existingTopics = await this.repository.listAllTopics();
    const pendingMeta = await this.settingsRepository.getValue<Record<string, InsightTopicBackupMeta>>(PENDING_TOPIC_META_KEY, {});
    const pendingEntries = Object.values(pendingMeta);
    const consumedPendingKeys = new Set<string>();
    const findPendingMeta = (agg: TopicAggregate): InsightTopicBackupMeta | undefined => {
      const exact = pendingMeta[agg.key];
      if (exact) return exact;
      const aggKeywords = new Set(agg.keywords);
      let best: InsightTopicBackupMeta | undefined;
      let bestOverlap = 1;
      for (const entry of pendingEntries) {
        const overlap = entry.keywords.filter((kw) => aggKeywords.has(kw)).length;
        if (overlap > bestOverlap) {
          best = entry;
          bestOverlap = overlap;
        }
      }
      return best;
    };
    const claimedExistingIds = new Set<number>();
    const matchExisting = (item: TopicAggregate): TopicRecord | undefined => {
      const exact = existingTopics.find((row) => row.key === item.key && !claimedExistingIds.has(row.id!));
      if (exact) {
        claimedExistingIds.add(exact.id!);
        return exact;
      }
      let best: TopicRecord | undefined;
      let bestSim = 0.6;
      for (const row of existingTopics) {
        if (claimedExistingIds.has(row.id!)) continue;
        const sim = cosineSimilarity(item.centroid, row.centroid);
        if (sim >= bestSim) {
          best = row;
          bestSim = sim;
        }
      }
      if (best) claimedExistingIds.add(best.id!);
      return best;
    };

    const topicInputs = analysis.topics.map((agg) => {
      const prior = matchExisting(agg);
      const importedMeta = findPendingMeta(agg);
      if (importedMeta) consumedPendingKeys.add(importedMeta.key);
      const priorCustom = Boolean(
        prior && (prior.isCustomTitle || prior.goalNote.trim() !== '' || prior.status !== 'active'),
      );
      const appliedMeta = priorCustom ? undefined : importedMeta;
      const topic: Omit<TopicRecord, 'id' | 'createdAt' | 'updatedAt'> & { id?: number; createdAt?: number } = {
        id: prior?.id,
        key: agg.key,
        title: prior?.isCustomTitle && prior.title ? prior.title : appliedMeta?.isCustomTitle && appliedMeta.title ? appliedMeta.title : agg.title,
        isCustomTitle: Boolean(prior?.isCustomTitle || appliedMeta?.isCustomTitle),
        keywords: agg.keywords,
        centroid: agg.centroid,
        status: appliedMeta ? appliedMeta.status : (prior?.status ?? 'active'),
        goalNote: appliedMeta ? appliedMeta.goalNote : (prior?.goalNote ?? ''),
        firstActiveAt: agg.firstActiveAt,
        lastActiveAt: agg.lastActiveAt,
        pageCount: agg.pageCount,
        uniqueUrlCount: agg.uniqueUrlCount,
        totalDwellMs: agg.totalDwellMs,
        unresolvedSearches: agg.unresolvedSearches,
        heatScore: agg.heatScore,
        topQueries: agg.topQueries,
        createdAt: prior?.createdAt,
      };
      return { topic, pages: agg.pages };
    });

    const topicStatusByKey = new Map<string, TopicStatus>(
      analysis.topics.map((agg, i) => [agg.key, topicInputs[i]!.topic.status]),
    );
    const feedbackByUrl = await this.getFeedbackMap();
    const dismissedTopicKeys = new Set(await this.settingsRepository.getValue<string[]>('dismissedInsightTopicKeys', []));
    const cards = buildRecommendations({
      topics: analysis.topics,
      topicStatusByKey,
      feedbackByUrl,
      dismissedTopicKeys,
      rawRecordCount: analysis.rawRecordCount,
      canonicalPageCount: analysis.canonicalPageCount,
      nonSearchCanonicalCount: analysis.nonSearchCanonicalCount,
      now,
    });

    const metrics: DigestMetrics = {
      periodKey,
      rangeDays: WINDOW_DAYS,
      rawRecordCount: analysis.rawRecordCount,
      canonicalPageCount: analysis.canonicalPageCount,
      nonSearchCanonicalCount: analysis.nonSearchCanonicalCount,
      topicCount: analysis.topics.length,
      reductionRatio: analysis.rawRecordCount > 0 ? 1 - analysis.canonicalPageCount / analysis.rawRecordCount : 0,
      totalDwellMs: analysis.totalDwellMs,
      todayDwellMs: analysis.todayDwellMs,
      todayDwellExactMs: analysis.todayDwellExactMs,
      todayDwellLegacyMs: analysis.todayDwellLegacyMs,
      todayDwellSource: analysis.todayDwellSource,
      unresolvedTopicCount: analysis.topics.filter((t) => t.unresolvedSearches > 0).length,
      topKeywords: analysis.topKeywords,
      topSearchQueries: analysis.topSearchQueries,
      topDomains: analysis.topDomains,
    };
    const summary = buildDigestSummary({ metrics, topics: analysis.topics, cards });
    const digestBase: Omit<DigestRecord, 'id' | 'createdAt'> = {
      type: 'daily',
      periodKey,
      summary,
      insightJson: JSON.stringify(metrics),
    };
    const idByKey = await this.repository.replaceSnapshot({ topics: topicInputs, digest: { ...digestBase, createdAt: now } });
    if (consumedPendingKeys.size > 0) {
      const remaining: Record<string, InsightTopicBackupMeta> = {};
      for (const [key, meta] of Object.entries(pendingMeta)) {
        if (!consumedPendingKeys.has(key)) remaining[key] = meta;
      }
      await this.settingsRepository.setValue(PENDING_TOPIC_META_KEY, remaining);
    }
    const allBundles = await this.repository.listBundles(true);
    const activeBundles = allBundles.filter((bundle) => bundle.topic.status !== 'archived');
    const activity = await this.buildActivityBrief(activeBundles, now);

    return {
      digest: { ...digestBase, createdAt: now },
      metrics,
      cards: cards.map((card) => ({
        ...card,
        topicId: card.topicKey ? idByKey.get(card.topicKey) : undefined,
      })),
      topics: activeBundles,
      activity,
      lastComputedAt: now,
      stale: false,
    };
  }

  private async buildActivityBrief(bundles: TopicBundle[], now: number): Promise<ActivityBrief> {
    const records = await this.historyRepository.getRecentSince(now - 14 * 86_400_000, 15_000);
    return buildActivityBrief(records, bundles, now);
  }

  private async buildCachedData(digest: DigestRecord, stale: boolean): Promise<DashboardInsightData> {
    const bundles = await this.repository.listBundles(true);
    const activeBundles = bundles.filter((b) => b.topic.status !== 'archived');
    const aggregates = bundles.map(bundleToAggregate);
    const topicStatusByKey = new Map<string, TopicStatus>(bundles.map((b) => [b.topic.key, b.topic.status]));
    const feedbackByUrl = await this.getFeedbackMap();
    const dismissedTopicKeys = new Set(await this.settingsRepository.getValue<string[]>('dismissedInsightTopicKeys', []));
    let metrics: DigestMetrics;
    try {
      metrics = JSON.parse(digest.insightJson) as DigestMetrics;
    } catch {
      metrics = {
        periodKey: digest.periodKey,
        rangeDays: WINDOW_DAYS,
        rawRecordCount: 0,
        canonicalPageCount: 0,
        topicCount: bundles.length,
        reductionRatio: 0,
        totalDwellMs: bundles.reduce((s, b) => s + b.topic.totalDwellMs, 0),
        todayDwellMs: 0,
        todayDwellExactMs: 0,
        todayDwellLegacyMs: 0,
        todayDwellSource: 'none',
        unresolvedTopicCount: bundles.filter((b) => b.topic.unresolvedSearches > 0).length,
        topKeywords: [],
        topSearchQueries: [],
        topDomains: [],
      };
    }
    if (!metrics.todayDwellSource) {
      metrics.todayDwellSource = metrics.todayDwellMs > 0 ? 'legacy' : 'none';
    }
    const cards = buildRecommendations({
      topics: aggregates,
      topicStatusByKey,
      feedbackByUrl,
      dismissedTopicKeys,
      rawRecordCount: metrics.rawRecordCount,
      canonicalPageCount: metrics.canonicalPageCount,
      nonSearchCanonicalCount: metrics.nonSearchCanonicalCount ?? metrics.canonicalPageCount,
      now: Date.now(),
    }).map((card) => ({
      ...card,
      topicId: card.topicKey ? bundles.find((b) => b.topic.key === card.topicKey)?.topic.id : undefined,
    }));

    const now = Date.now();
    const activity = await this.buildActivityBrief(activeBundles, now);

    return {
      digest,
      metrics,
      cards,
      topics: activeBundles,
      activity,
      lastComputedAt: digest.createdAt,
      stale,
    };
  }

  private async getFeedbackMap(): Promise<Map<string, FeedbackValue>> {
    const stored = await this.settingsRepository.getValue<Record<string, FeedbackValue>>('insightUrlFeedback', {});
    const map = new Map<string, FeedbackValue>();
    for (const [url, value] of Object.entries(stored)) {
      if (value === 'up' || value === 'down') map.set(url, value);
    }
    return map;
  }

  async setUrlFeedback(url: string, value: FeedbackValue | null): Promise<void> {
    const stored = await this.settingsRepository.getValue<Record<string, FeedbackValue>>('insightUrlFeedback', {});
    const next = { ...stored };
    const canonical = canonicalizeUrl(url);
    if (value === null) {
      delete next[url];
      delete next[canonical];
    } else {
      next[url] = value;
      next[canonical] = value;
    }
    await this.settingsRepository.setValue('insightUrlFeedback', next);
    // Keep topicPages untouched (derived); cards read feedback map on every load.
  }

  async listUrlFeedback(): Promise<Record<string, FeedbackValue>> {
    return this.settingsRepository.getValue<Record<string, FeedbackValue>>('insightUrlFeedback', {});
  }

  async exportBackup(): Promise<InsightsBackup> {
    const topics = await this.repository.listAllTopics();
    const topicMeta: InsightsBackup['topicMeta'] = topics
      .filter((topic) => topic.isCustomTitle || topic.goalNote.trim() !== '' || topic.status !== 'active')
      .map((topic) => ({
        key: topic.key,
        keywords: topic.keywords,
        title: topic.isCustomTitle ? topic.title : undefined,
        isCustomTitle: Boolean(topic.isCustomTitle),
        goalNote: topic.goalNote,
        status: topic.status,
      }));
    const rawFeedback = await this.listUrlFeedback();
    const urlFeedback: Record<string, FeedbackValue> = {};
    for (const [url, value] of Object.entries(rawFeedback)) {
      if (value === 'up' || value === 'down') urlFeedback[url] = value;
    }
    const dismissedTopicKeys = await this.settingsRepository.getValue<string[]>('dismissedInsightTopicKeys', []);
    return { topicMeta, urlFeedback, dismissedTopicKeys };
  }

  async applyBackup(insights: InsightsBackup, mode: ImportMode): Promise<void> {
    const incomingFeedback: Record<string, FeedbackValue> = {};
    for (const [url, value] of Object.entries(insights.urlFeedback)) {
      if (value === 'up' || value === 'down') incomingFeedback[url] = value;
    }
    const incomingPending: Record<string, InsightTopicBackupMeta> = {};
    for (const meta of insights.topicMeta) {
      incomingPending[meta.key] = meta;
    }
    if (mode === 'replace') {
      await this.settingsRepository.setValue('insightUrlFeedback', incomingFeedback);
      await this.settingsRepository.setValue('dismissedInsightTopicKeys', Array.from(new Set(insights.dismissedTopicKeys)));
      await this.settingsRepository.setValue(PENDING_TOPIC_META_KEY, incomingPending);
    } else {
      const currentFeedback = await this.listUrlFeedback();
      await this.settingsRepository.setValue('insightUrlFeedback', { ...currentFeedback, ...incomingFeedback });
      const currentDismissed = await this.settingsRepository.getValue<string[]>('dismissedInsightTopicKeys', []);
      await this.settingsRepository.setValue(
        'dismissedInsightTopicKeys',
        Array.from(new Set([...currentDismissed, ...insights.dismissedTopicKeys])),
      );
      const currentPending = await this.settingsRepository.getValue<Record<string, InsightTopicBackupMeta>>(PENDING_TOPIC_META_KEY, {});
      await this.settingsRepository.setValue(PENDING_TOPIC_META_KEY, { ...incomingPending, ...currentPending });
    }
    await this.db.digests.clear();
    notifyDataChanged('insights');
  }

  async getUrlFeedback(url: string): Promise<FeedbackValue | null> {
    const map = await this.getFeedbackMap();
    return map.get(url) ?? map.get(canonicalizeUrl(url)) ?? null;
  }

  async dismissTopic(key: string): Promise<void> {
    const current = await this.settingsRepository.getValue<string[]>('dismissedInsightTopicKeys', []);
    if (!current.includes(key)) {
      await this.settingsRepository.setValue('dismissedInsightTopicKeys', [...current, key]);
    }
  }

  async restoreDismissedTopics(): Promise<void> {
    await this.settingsRepository.setValue('dismissedInsightTopicKeys', []);
  }

  async getDismissedCount(): Promise<number> {
    const current = await this.settingsRepository.getValue<string[]>('dismissedInsightTopicKeys', []);
    return current.length;
  }

  async updateTopicMeta(id: number, patch: { title?: string; goalNote?: string; status?: TopicStatus }): Promise<TopicRecord> {
    return this.repository.updateTopic(id, patch);
  }

  async deleteTopicGrouping(id: number): Promise<void> {
    await this.repository.deleteTopicGrouping(id);
    notifyDataChanged('topics');
  }

  async rebuildIfStale(): Promise<boolean> {
    const lastAuto = await this.settingsRepository.getValue<number>('insightsLastAutoRebuildAt', 0);
    if (Date.now() - lastAuto < AUTO_REBUILD_INTERVAL_MS) return false;
    const latest = await this.historyRepository.query({ limit: 1, sortBy: 'lastVisitTime', sortDirection: 'desc' });
    if (latest.total === 0) return false;
    const newestTime = latest.items[0]?.lastVisitTime ?? 0;
    const digest = await this.repository.getDigest('daily', this.periodKey());
    if (digest && digest.createdAt >= newestTime) return false;
    await this.getDashboardData(true);
    await this.settingsRepository.setValue('insightsLastAutoRebuildAt', Date.now());
    notifyDataChanged('insights');
    return true;
  }
}

export const insightService = new InsightService(database);
