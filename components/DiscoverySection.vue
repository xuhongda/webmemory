<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { RefreshCw, ChevronDown, Search, Columns2, Rows3, Info } from 'lucide-vue-next';
import type {
  DiscoverCategoryId,
  DiscoverDisplayItem,
  DiscoveryOverview,
  DiscoverSortMode,
  DiscoverViewMode,
  FavoriteRecord,
  PlatformExploration,
  PlatformExplorationKeyword,
  RecommendationRecord,
  SearchEngineId,
} from '../types';
import { discoveryService, type DiscoveryRefreshStage } from '../services/discoveryService';
import { requestCrawlPermissions } from '../services/permissionService';
import { openOriginalUrl, pushToast, refreshTick } from '../app/state';
import { getRecommendedSearchEngine, getSearchEngineLabel } from '../utils/searchEngines';
import { DEFAULT_DISCOVERY_SOURCES } from '../services/discoverConfig';
import { trackPageInteractively } from '../utils/trackPage';
import { DISCOVER_CATEGORIES, classifyContentCategory } from '../analysis/categories';
import { decodeHtmlEntities } from '../analysis/contentParser';
import { getLocalDayStart } from '../utils/date';
import { buildMixedFeed } from '../utils/mixedFeed';
import { t, type MessageKey } from '../i18n';
import RecommendationCard from './RecommendationCard.vue';
import PlatformExploreCard from './PlatformExploreCard.vue';

type DisplayItem = DiscoverDisplayItem;

type CategoryFilter = DiscoverCategoryId | 'favorites';

const props = defineProps<{ hasPermission: boolean; refreshKey?: number }>();
const emit = defineEmits<{ tracked: []; changed: []; openFollowing: [] }>();

const overview = ref<DiscoveryOverview | null>(null);
const loading = ref(true);
const refreshing = ref(false);
const showSearchPanel = ref(false);
/** 来源说明默认收起：标题已经说明“按你关心的挑好了”，细节只在用户主动点开时出现。 */
const showFeedMeta = ref(false);

const searchSelected = ref<string[]>([]);
const searchEngine = ref<SearchEngineId>(getRecommendedSearchEngine());
const searching = ref(false);
const lastSearchMessages = ref<string[]>([]);
const platformSearchingId = ref<string | null>(null);
const platformSearchMessages = ref<Record<string, string>>({});

const activeCategory = ref<CategoryFilter>('all');
const sortMode = ref<DiscoverSortMode>('recommended');
const favoriteBusy = ref<string[]>([]);
/**
 * 滚动即续：首屏 12 条，快滑到底时自动续一批，全程不需要用户选“看多少”。
 * 只要还有没露过面的候选就继续给——「到底」只代表确实没有新内容，不是池子跑满。
 */
const FEED_PAGE_SIZE = 12;
/** 续页一次多要一些：单次组装成本比多滑两屏更贵，攒够再给。 */
const FEED_LOAD_SIZE = 24;
const visibleCount = ref(FEED_PAGE_SIZE);
const feedSentinel = ref<HTMLElement | null>(null);
/** 续页追加的条目（首屏之外的候选），来自 discoveryService.loadMoreFeed。 */
const moreRecommendations = ref<RecommendationRecord[]>([]);
const loadingMore = ref(false);
const feedExhausted = ref(false);
/** 续页请求失败后的退避时刻：不在用户滑动时反复打网络，也不把失败说成「没有更多」。 */
let loadMoreRetryAt = 0;
const LOAD_MORE_RETRY_MS = 60_000;
const hasMore = computed(() => visibleCount.value < items.value.length);

const viewMode = computed<DiscoverViewMode>(() => overview.value?.viewMode ?? 'card');
const platformExplorations = computed<PlatformExploration[]>(
  () => overview.value?.platformExplorations ?? [],
);
const searchEngineLabel = computed(() => getSearchEngineLabel(overview.value?.defaultSearchEngine ?? searchEngine.value));

function categoryLabel(id: DiscoverCategoryId): string {
  return t(`cat.${id}` as MessageKey);
}

function cleanText(raw: string): string {
  return decodeHtmlEntities(raw ?? '').replace(/\s+/g, ' ').trim();
}

function toDisplayFromRecommendation(rec: RecommendationRecord, isFavorite: boolean): DisplayItem {
  return {
    externalId: rec.externalId,
    url: rec.url,
    title: cleanText(rec.title),
    summary: cleanText(rec.summary),
    sourceTitle: cleanText(rec.sourceTitle),
    sourceDomain: rec.sourceDomain,
    publishedAt: rec.publishedAt,
    sourceType: rec.sourceType,
    ...(rec.matchedTopicTitle ? { matchedTopicTitle: cleanText(rec.matchedTopicTitle) } : {}),
    reasons: rec.reasons.map((r) => cleanText(r)),
    relevance: rec.relevance ?? rec.score,
    discoveredAt: rec.discoveredAt ?? rec.fetchedAt,
    isFavorite,
    category: classifyContentCategory(rec.title, rec.summary, rec.matchedTopicTitle ?? rec.sourceTitle),
    ...(rec.imageUrl ? { imageUrl: rec.imageUrl } : {}),
    ...(rec.hotPlatform ? { hotPlatform: rec.hotPlatform } : {}),
    ...(typeof rec.hotRank === 'number' ? { hotRank: rec.hotRank } : {}),
    original: rec,
  };
}

function toDisplayFromFavorite(fav: FavoriteRecord): DisplayItem {
  return {
    externalId: fav.externalId,
    url: fav.url,
    title: cleanText(fav.title),
    summary: cleanText(fav.summary),
    sourceTitle: cleanText(fav.sourceTitle),
    sourceDomain: fav.sourceDomain,
    publishedAt: fav.publishedAt,
    sourceType: fav.sourceType,
    ...(fav.matchedTopicTitle ? { matchedTopicTitle: cleanText(fav.matchedTopicTitle) } : {}),
    reasons: [t('discover.savedReason')],
    relevance: 0,
    discoveredAt: fav.savedAt,
    savedAt: fav.savedAt,
    isFavorite: true,
    category: classifyContentCategory(fav.title, fav.summary, fav.matchedTopicTitle ?? fav.sourceTitle),
    ...(fav.imageUrl ? { imageUrl: fav.imageUrl } : {}),
    ...(fav.hotPlatform ? { hotPlatform: fav.hotPlatform } : {}),
    ...(typeof fav.hotRank === 'number' ? { hotRank: fav.hotRank } : {}),
    original: null,
  };
}

const recommendationItems = computed<DisplayItem[]>(() => {
  const current = overview.value;
  if (!current) return [];
  const favoriteIds = new Set(current.favorites.map((fav) => fav.externalId));
  // 首屏来自 overview，往下滑时由续页追加：两段用同一套展示规则，续页的条目不会长成另一种卡片。
  return [...current.recommendations, ...moreRecommendations.value].map((rec) =>
    toDisplayFromRecommendation(rec, favoriteIds.has(rec.externalId)),
  );
});

const favoriteItems = computed<DisplayItem[]>(() => overview.value?.favorites.map(toDisplayFromFavorite) ?? []);

const categoryCounts = computed<Record<string, number>>(() => {
  const counts: Record<string, number> = { all: recommendationItems.value.length, favorites: favoriteItems.value.length };
  for (const category of DISCOVER_CATEGORIES) {
    if (category.id === 'all') continue;
    counts[category.id] = recommendationItems.value.filter((item) => item.category === category.id).length;
  }
  return counts;
});

const categoryChips = computed(() => {
  const base = DISCOVER_CATEGORIES.filter((c) => c.id === 'all' || (categoryCounts.value[c.id] ?? 0) > 0).map((category) => ({
    id: category.id as CategoryFilter,
    label: t(`cat.${category.id}` as MessageKey),
    count: categoryCounts.value[category.id] ?? 0,
  }));
  if (favoriteItems.value.length > 0 || activeCategory.value === 'favorites') {
    base.push({ id: 'favorites' as CategoryFilter, label: t('cat.favorites'), count: favoriteItems.value.length });
  }
  return base;
});

function sortItems(list: DisplayItem[], favoritesOnly: boolean): DisplayItem[] {
  const next = [...list];
  if (sortMode.value === 'latest') {
    next.sort((a, b) => (b.publishedAt || b.discoveredAt) - (a.publishedAt || a.discoveredAt) || b.discoveredAt - a.discoveredAt);
    return next;
  }
  if (sortMode.value === 'relevance') {
    if (favoritesOnly) next.sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
    else next.sort((a, b) => b.relevance - a.relevance || (b.original?.score ?? 0) - (a.original?.score ?? 0));
    return next;
  }
  if (favoritesOnly) next.sort((a, b) => (b.savedAt ?? b.discoveredAt) - (a.savedAt ?? a.discoveredAt));
  return next;
}

const items = computed<DisplayItem[]>(() => {
  const favoritesOnly = activeCategory.value === 'favorites';
  const source = favoritesOnly ? favoriteItems.value : recommendationItems.value;
  if (activeCategory.value !== 'all' && !favoritesOnly) {
    return sortItems(source.filter((item) => item.category === activeCategory.value), false);
  }
  return sortItems(source, favoritesOnly);
});

const summaryText = computed(() => {
  const current = overview.value;
  if (!current) return '';
  if (current.recommendations.length === 0) {
    if (current.stats.totalStored === 0) return t('discover.summaryEmpty');
    return t('discover.summaryFilteredEmpty');
  }
  return t('discover.summaryReady');
});

/** 站点名只留最认得出来的那半截，英文长标题退回到域名，避免把 RSS 副标题整条搬上来。 */
function shortenSourceTitle(raw: string, domain: string): string {
  const head = (raw.split(/\s+[-—–|｜·]+\s+|：|:/)[0] ?? raw).replace(/\s+/g, ' ').trim();
  const looksEnglish = /^[\x20-\x7F]+$/.test(head);
  if (looksEnglish && head.length > 12 && domain) return domain.replace(/^www\./, '');
  return head.length > 14 ? `${head.slice(0, 14)}…` : head;
}

/** 用“来自哪几个站”代替“给了多少条”，可信又不制造清库存的压力。顺序跟着列表走，跟第一屏对得上。 */
const sourceLine = computed(() => {
  const current = overview.value;
  if (!current) return '';
  const domainByTitle = new Map<string, string>();
  for (const feed of current.feeds) {
    if (feed.title) domainByTitle.set(feed.title, feed.domain || '');
  }
  const names: string[] = [];
  for (const item of current.recommendations) {
    const raw = (item.sourceTitle || item.sourceDomain || '').trim();
    if (!raw) continue;
    const title = shortenSourceTitle(raw, domainByTitle.get(raw) ?? item.sourceDomain ?? '');
    if (title && !names.includes(title)) names.push(title);
    if (names.length >= 4) break;
  }
  if (names.length === 0) {
    for (const feed of current.feeds) {
      if (!feed.enabled) continue;
      const title = shortenSourceTitle((feed.title || '').trim(), (feed.domain || '').trim());
      if (title && !names.includes(title)) names.push(title);
    }
    if (names.length === 0) return '';
  }
  const head = names.slice(0, 3).join('、');
  return names.length > 3
    ? t('discover.sourcesLineMore', { names: head })
    : t('discover.sourcesLine', { names: head });
});

const hasFreshToday = computed(() => (overview.value?.stats.freshCount ?? 0) > 0);

type FeedEntry = { key: string; item?: DisplayItem; platform?: PlatformExploration };

const visibleItems = computed(() => items.value.slice(0, visibleCount.value));

watch([activeCategory, sortMode], () => {
  visibleCount.value = FEED_PAGE_SIZE;
});

function revealMore(): void {
  if (!hasMore.value) return;
  visibleCount.value = Math.min(items.value.length, visibleCount.value + FEED_PAGE_SIZE);
}

/**
 * 续页：把「已经给过的」整批报给服务层，换一批没露过面的。
 * 只有服务层明确说没有新候选（exhausted）时才收尾，绝不用内部池子大小替用户决定还能看多久。
 */
async function loadMore(): Promise<void> {
  if (loadingMore.value || feedExhausted.value) return;
  if (Date.now() < loadMoreRetryAt) return;
  loadingMore.value = true;
  try {
    const seen = new Set<string>(recommendationItems.value.map((item) => item.externalId));
    for (const fav of overview.value?.favorites ?? []) seen.add(fav.externalId);
    const next = await discoveryService.loadMoreFeed({ excludeExternalIds: [...seen], limit: FEED_LOAD_SIZE });
    if (next.items.length > 0) moreRecommendations.value = [...moreRecommendations.value, ...next.items];
    if (next.exhausted || next.items.length === 0) feedExhausted.value = true;
  } catch {
    // 续页失败不打断阅读，也不谎报「看完」：一分钟后用户再滑到底时重试。
    loadMoreRetryAt = Date.now() + LOAD_MORE_RETRY_MS;
  } finally {
    loadingMore.value = false;
  }
}

let fillFrame = 0;

/** 哨兵进入“视口下方 600px”就续一批；页面不够长时继续补齐，直到哨兵离开缓冲带或确实没内容了。 */
function fillViewport(): void {
  if (fillFrame) return;
  fillFrame = requestAnimationFrame(() => {
    fillFrame = 0;
    const el = feedSentinel.value;
    if (!el) return;
    if (el.getBoundingClientRect().top > window.innerHeight + 600) return;
    if (hasMore.value) {
      revealMore();
      fillViewport();
      return;
    }
    // 本批已经全部露出但还有未见过面的候选：静默续一批，用户感知不到“翻页”。
    if (!feedExhausted.value && !loadingMore.value) {
      void loadMore().then(() => fillViewport());
    }
  });
}

function onFeedScroll(): void {
  fillViewport();
}

watch(visibleCount, () => fillViewport());
watch(feedSentinel, () => fillViewport());

// 常访平台探索不再单列一整块，而是按间隔插进瀑布流，和内容卡共用一套卡片语言。
/** 每 4 条内容后插一张探索卡：位置固定，不随可见条数变化，续载时不会整体跳动。 */
const PLATFORM_CARD_EVERY = 4;
const feedEntries = computed<FeedEntry[]>(() =>
  buildMixedFeed(
    visibleItems.value.filter((item) => item.externalId !== featuredHotId.value),
    platformExplorations.value,
    {
      every: PLATFORM_CARD_EVERY,
      exhausted: visibleItems.value.length >= items.value.length,
    },
  ),
);

function displayItemOf(entry: FeedEntry): DisplayItem {
  return entry.item as DisplayItem;
}

function platformOf(entry: FeedEntry): PlatformExploration {
  return entry.platform as PlatformExploration;
}

const featuredHotItem = computed(() => {
  // 一屏最多一张热榜通栏焦点卡：挑首屏可见窗口里第一条热榜并放到瀑布流正上方独立通栏渲染，
  // 后面的热榜仍按普通列宽排。单独放在流外，是为了避免 CSS 多列 column-span 把前一张卡挤歪。
  return visibleItems.value.slice(0, FEED_PAGE_SIZE).find((item) => item.sourceType === 'hot') ?? null;
});
const featuredHotId = computed(() => featuredHotItem.value?.externalId ?? '');

function timeLabelOf(entry: FeedEntry): string {
  return formatTimeLabel(displayItemOf(entry));
}

function favoriteBusyOf(entry: FeedEntry): boolean {
  return favoriteBusy.value.includes(displayItemOf(entry).externalId);
}

function onVote(entry: FeedEntry, value: 'up' | 'down') {
  void vote(displayItemOf(entry), value);
}

function onFavorite(entry: FeedEntry) {
  void toggleFavorite(displayItemOf(entry));
}

function onTrack(entry: FeedEntry) {
  void trackRec(displayItemOf(entry).url);
}

function onOpen(entry: FeedEntry) {
  openOriginalUrl(displayItemOf(entry).url);
}

const bootstrapping = ref(false);
const bootstrapStage = ref<DiscoveryRefreshStage>('sources');
const bootstrapElapsedSeconds = ref(0);
const bootstrapSummary = ref<{ ran: boolean; feedsChecked: number; saved: number; feedCount: number } | null>(null);
let bootstrapTimer: number | undefined;

function startBootstrapTimer(): void {
  stopBootstrapTimer();
  bootstrapElapsedSeconds.value = 0;
  bootstrapTimer = window.setInterval(() => {
    bootstrapElapsedSeconds.value += 1;
  }, 1000);
}

function stopBootstrapTimer(): void {
  if (bootstrapTimer !== undefined) {
    window.clearInterval(bootstrapTimer);
    bootstrapTimer = undefined;
  }
}

const bootstrapStageText = computed(() => {
  const key = `discover.bootstrapStage${bootstrapStage.value.charAt(0).toUpperCase()}${bootstrapStage.value.slice(1)}` as MessageKey;
  return t(key);
});

const bootstrapElapsedText = computed(() =>
  t('discover.bootstrapElapsed', { seconds: bootstrapElapsedSeconds.value }),
);

/** 库里一条推荐都没有时自动补内容：先按常看站点找源（一个都没有就内置兜底），再抓一轮。 */
async function runBootstrap(options: { ignoreCooldown?: boolean } = {}) {
  if (bootstrapping.value || refreshing.value) return;
  if (!props.hasPermission) return;
  if (overview.value && overview.value.stats.totalStored > 0) return;
  bootstrapping.value = true;
  bootstrapStage.value = 'sources';
  startBootstrapTimer();
  try {
    const result = await discoveryService.bootstrapIfEmpty({
      ...options,
      onProgress: (progress) => {
        bootstrapStage.value = progress.stage;
      },
    });
    if (!result.ran) return;
    bootstrapSummary.value = result;
    await load();
    emit('changed');
  } catch {
    bootstrapSummary.value = { ran: true, feedsChecked: 0, saved: 0, feedCount: 0 };
    // 失败信息由空状态与「刷新发现」给出，不弹重复报错
  } finally {
    stopBootstrapTimer();
    bootstrapping.value = false;
  }
}

watch(
  () => props.hasPermission,
  (granted) => {
    if (granted) void runBootstrap({ ignoreCooldown: true });
  },
);

const builtinDomainSet = new Set(
  DEFAULT_DISCOVERY_SOURCES.map((source) => {
    try {
      return new URL(source.url).hostname;
    } catch {
      return '';
    }
  }),
);

/** 只在“首次兜底的内置来源”时才提醒：这时候内容还代表不了你的兴趣。 */
const builtinOnlyFeeds = computed(() => {
  const feeds = overview.value?.feeds ?? [];
  if (!feeds.length) return false;
  return feeds.every((feed) => builtinDomainSet.has(feed.domain));
});

const emptyMessage = computed(() => {
  if (activeCategory.value === 'favorites' && favoriteItems.value.length === 0) {
    return t('discover.emptyFavorites');
  }
  if (activeCategory.value !== 'all' && activeCategory.value !== 'favorites' && recommendationItems.value.length > 0) {
    return t('discover.emptyCategory');
  }
  if (!props.hasPermission) return t('discover.emptyNoPerm');
  if (overview.value && overview.value.feeds.length === 0) {
    return bootstrapSummary.value?.ran ? t('discover.emptyNoFeedsAfterTry') : t('discover.emptyNoFeeds');
  }
  if (bootstrapSummary.value?.ran && bootstrapSummary.value.saved === 0) {
    return t('discover.emptyNoItemsAfterTry');
  }
  return t('discover.emptyDefault');
});

let loadToken = 0;

async function load() {
  const token = ++loadToken;
  try {
    const next = await discoveryService.getOverview();
    if (token !== loadToken) return;
    // 一次刷新就是新的一轮：续页追加的条目与「到底」判定都归零，重新从首屏开始。
    moreRecommendations.value = [];
    feedExhausted.value = false;
    visibleCount.value = FEED_PAGE_SIZE;
    overview.value = next;
    if (!showSearchPanel.value) searchEngine.value = next.defaultSearchEngine;
  } catch (err) {
    if (token === loadToken) pushToast('error', t('discover.loadFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    if (token === loadToken) loading.value = false;
  }
}

async function refreshAll() {
  if (refreshing.value) return;
  refreshing.value = true;
  try {
    const granted = await requestCrawlPermissions();
    if (!granted) {
      pushToast('error', t('discover.permNeededRefresh'));
      return;
    }
    if (!(await discoveryService.getEnabledSetting())) await discoveryService.setEnabled(true);
    const result = await discoveryService.refreshFeedsAndScore(12, { discoverSources: true });
    if (result.feedsChecked === 0) {
      pushToast('info', t('discover.refreshNoFeeds'), 6500);
    } else {
      const failed = result.feedsFailed > 0 ? t('discover.refreshFailedSources', { n: result.feedsFailed }) : '';
      pushToast('success', t('discover.refreshSuccess', { checked: result.feedsChecked, saved: result.scoredSaved, failed }), 5000);
    }
    await load();
    emit('changed');
  } catch (err) {
    pushToast('error', t('discover.refreshFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    refreshing.value = false;
  }
}

function openSearchPanel() {
  if (!overview.value) return;
  searchSelected.value = overview.value.suggestedQueries.slice(0, 3);
  searchEngine.value = overview.value.defaultSearchEngine;
  lastSearchMessages.value = [];
  showSearchPanel.value = true;
}

async function runSearch() {
  if (searching.value) return;
  searching.value = true;
  try {
    const granted = await requestCrawlPermissions();
    if (!granted) {
      pushToast('error', t('discover.permNeededSearch'));
      return;
    }
    await discoveryService.updatePreferences({ defaultSearchEngine: searchEngine.value }).catch(() => undefined);
    const result = await discoveryService.runConfirmedSearch(searchSelected.value, searchEngine.value);
    lastSearchMessages.value = result.messages;
    pushToast(result.saved > 0 ? 'success' : 'info', t('discover.searchDone', { n: result.saved }), 5000);
    await load();
    emit('changed');
  } catch (err) {
    pushToast('error', t('discover.searchFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    searching.value = false;
  }
}

function explorePlatformName(platform: PlatformExploration): string {
  return t(`explore.platform.${platform.id}` as MessageKey);
}

function openPlatformSearch(keyword: PlatformExplorationKeyword) {
  openOriginalUrl(keyword.platformSearchUrl);
}

function openPlatformHome(platform: PlatformExploration) {
  openOriginalUrl(platform.siteUrl);
}

async function searchPlatformPublic(platform: PlatformExploration) {
  const keyword = platform.keywords[0];
  if (!keyword || platformSearchingId.value) return;
  platformSearchingId.value = platform.id;
  try {
    const granted = await requestCrawlPermissions();
    if (!granted) {
      pushToast('error', t('discover.permNeededSearch'));
      return;
    }
    const result = await discoveryService.runPlatformExplorationSearch(platform.id, keyword.query);
    platformSearchMessages.value = {
      ...platformSearchMessages.value,
      [platform.id]: result.messages[0] ?? '',
    };
    pushToast(result.saved > 0 ? 'success' : 'info', t('discover.searchDone', { n: result.saved }), 5000);
    await load();
    emit('changed');
  } catch (err) {
    pushToast('error', t('discover.searchFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    platformSearchingId.value = null;
  }
}

async function vote(item: DisplayItem, value: 'up' | 'down') {
  if (!item.original) return;
  try {
    const nextValue = item.original.feedback === value ? null : value;
    await discoveryService.setRecommendationFeedback(item.externalId, nextValue);
    if (nextValue === 'down') pushToast('info', t('discover.voteDownToast'), 2200);
    await load();
    emit('changed');
  } catch (err) {
    pushToast('error', t('discover.voteFailed', { msg: err instanceof Error ? err.message : String(err) }));
  }
}

async function toggleFavorite(item: DisplayItem) {
  if (favoriteBusy.value.includes(item.externalId)) return;
  favoriteBusy.value.push(item.externalId);
  try {
    await discoveryService.setFavorite(
      {
        externalId: item.externalId,
        url: item.url,
        title: item.title,
        summary: item.summary,
        sourceTitle: item.sourceTitle,
        sourceDomain: item.sourceDomain,
        publishedAt: item.publishedAt,
        sourceType: item.sourceType,
        ...(item.matchedTopicTitle ? { matchedTopicTitle: item.matchedTopicTitle } : {}),
        ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
        ...(item.hotPlatform ? { hotPlatform: item.hotPlatform } : {}),
        ...(typeof item.hotRank === 'number' ? { hotRank: item.hotRank } : {}),
      },
      !item.isFavorite,
    );
    await load();
    emit('changed');
  } catch (err) {
    pushToast('error', t('discover.favFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    favoriteBusy.value = favoriteBusy.value.filter((id) => id !== item.externalId);
  }
}

async function trackRec(url: string) {
  const interval = overview.value?.followingDefaultInterval ?? 360;
  const tracked = await trackPageInteractively(url, interval);
  if (tracked) {
    emit('tracked');
    emit('changed');
  }
}

async function setViewMode(mode: DiscoverViewMode) {
  if (!overview.value || viewMode.value === mode) return;
  try {
    await discoveryService.setViewMode(mode);
    overview.value.viewMode = mode;
  } catch (err) {
    pushToast('error', t('discover.viewFailed', { msg: err instanceof Error ? err.message : String(err) }));
  }
}

function formatTimeLabel(item: DisplayItem): string {
  const shortDate = (ts: number) => {
    const d = new Date(ts);
    return t('common.monthDay', { m: d.getMonth() + 1, d: d.getDate() });
  };
  if (item.savedAt) return t('discover.timeSaved', { date: shortDate(item.savedAt) });
  if (item.publishedAt > 0) {
    const diffMs = Date.now() - item.publishedAt;
    const hours = Math.floor(diffMs / 3_600_000);
    if (hours < 1) return t('discover.timeJustNow');
    if (hours < 24) return t('discover.timeHoursAgo', { n: hours });
    const days = Math.floor(hours / 24);
    if (days < 7) return t('common.daysAgo', { n: days });
    return shortDate(item.publishedAt);
  }
  const todayStart = getLocalDayStart(Date.now());
  const diffDays = Math.round((todayStart - getLocalDayStart(item.discoveredAt)) / 86_400_000);
  if (diffDays <= 0) return t('discover.timeTodayFound');
  if (diffDays === 1) return t('discover.timeYesterdayFound');
  return t('discover.timeDaysAgoFound', { n: diffDays });
}

watch(() => props.refreshKey, () => void load());
watch(refreshTick, () => void load());
onMounted(async () => {
  window.addEventListener('scroll', onFeedScroll, { passive: true });
  window.addEventListener('resize', onFeedScroll);
  fillViewport();
  await load();
  // 第一次进来（或刚授权）：不用点“刷新发现”，直接自动补一轮内容，并给出进度反馈。
  await runBootstrap();
});

onUnmounted(() => {
  window.removeEventListener('scroll', onFeedScroll);
  window.removeEventListener('resize', onFeedScroll);
  if (fillFrame) cancelAnimationFrame(fillFrame);
  stopBootstrapTimer();
});
defineExpose({ reload: load });
</script>

<template>
  <section class="discover-feed space-y-4" :aria-label="t('discover.aria')">
    <div class="discover-feed-head flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="flex items-center gap-1.5">
          <p
            class="tracking-[-0.01em]"
            :class="items.length ? 'text-[15px] font-semibold text-[#1D1D1F]' : 'text-[12.5px] font-normal text-[#86868B]'"
            data-discovery-summary
          >{{ summaryText }}</p>
          <button
            v-if="overview && summaryText === t('discover.summaryReady')"
            type="button"
            class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[#B6C2D2] transition-colors hover:bg-white hover:text-[#5B6573]"
            :title="t('discover.metaToggle')"
            :aria-label="t('discover.metaToggle')"
            :aria-expanded="showFeedMeta"
            data-action="toggle-feed-meta"
            @click="showFeedMeta = !showFeedMeta"
          >
            <Info class="h-3.5 w-3.5" :stroke-width="2" />
          </button>
        </div>
        <div v-if="showFeedMeta && overview" class="mt-1.5 max-w-[560px] space-y-1 text-[12px] leading-[1.7] text-[#8A94A6]" data-discovery-meta>
          <p class="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span v-if="sourceLine" data-discovery-sources>{{ sourceLine }}</span>
            <span v-if="sourceLine && hasFreshToday" class="text-[#DDE5EE]">·</span>
            <span v-if="hasFreshToday" data-discovery-fresh>{{ t('discover.freshLine') }}</span>
          </p>
          <p v-if="builtinOnlyFeeds" data-discovery-builtin-hint>{{ t('discover.builtinOnlyHint') }}</p>
        </div>
      </div>
      <div v-if="hasPermission" class="discover-feed-actions flex items-center gap-1">
        <button
          class="discover-icon-button"
          :title="t('discover.searchMore')"
          :aria-label="t('discover.searchMore')"
          data-action="open-search-panel"
          @click="openSearchPanel"
        >
          <Search class="h-4 w-4" :stroke-width="1.9" />
        </button>
        <button
          class="discover-icon-button"
          :title="refreshing ? t('discover.refreshing') : t('discover.refresh')"
          :aria-label="refreshing ? t('discover.refreshing') : t('discover.refresh')"
          :disabled="refreshing"
          data-action="refresh-discovery"
          @click="refreshAll"
        >
          <RefreshCw class="h-4 w-4" :stroke-width="1.9" :class="{ 'animate-spin': refreshing }" />
        </button>
      </div>
    </div>

    <div
      v-if="overview?.latestUnreadUpdate && overview.stats.unreadUpdates > 0"
      class="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-black/[0.035] px-3.5 py-2.5"
      data-update-hint
    >
      <span class="min-w-0 flex-1 truncate text-[12.5px] text-[#6E6E73]">{{ t('discover.unreadHint', { title: overview.latestUnreadUpdate.title }) }}</span>
      <button class="shrink-0 rounded-full px-2.5 py-1 text-[12px] font-medium text-[#2E5FE0] transition-colors hover:bg-black/[0.04]" @click="emit('openFollowing')">{{ t('discover.view') }}</button>
    </div>

    <div v-if="showSearchPanel" class="rounded-[18px] bg-white p-5 shadow-[0_2px_12px_rgba(15,23,42,0.06)] ring-1 ring-slate-900/[0.04]" role="region" :aria-label="t('discover.searchPanelAria')">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h3 class="text-[15px] font-semibold text-[#202733]">{{ t('discover.searchPanelTitle') }}</h3>
          <p class="mt-1 text-[12px] text-[#5B6573]">{{ t('discover.searchPanelDesc') }}</p>
        </div>
        <button class="btn-secondary !h-7 !px-2.5 !text-[12px]" @click="showSearchPanel = false">{{ t('common.close') }}</button>
      </div>
      <div class="mt-4 flex flex-wrap gap-2">
        <label
          v-for="q in overview?.suggestedQueries ?? []"
          :key="q"
          class="inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-[12px] transition-colors"
          :class="searchSelected.includes(q) ? 'border-[#D5DCE7] bg-[#F8FAFC] text-[#202733]' : 'border-[#E6EAF1] bg-white text-[#5B6573] hover:border-[#D5DCE7]'"
        >
          <input v-model="searchSelected" type="checkbox" :value="q" class="accent-[#3568D4]" />{{ q }}
        </label>
        <span v-if="!overview?.suggestedQueries.length" class="text-[12px] text-[#5B6573]">{{ t('discover.noSuggestedQueries') }}</span>
      </div>
      <div class="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#EDF0F5] pt-4">
        <div class="min-w-0">
          <label class="flex items-center gap-2 text-[12px] text-[#5B6573]">
            {{ t('discover.searchSource') }}
            <select v-model="searchEngine" class="input !w-auto !min-h-8 !py-1 !text-[12px]" :aria-label="t('discover.searchSourceAria')">
              <option value="baidu">百度（中文内容）</option>
              <option value="bing">必应（技术资料）</option>
              <option value="duckduckgo">DuckDuckGo（海外网络）</option>
            </select>
          </label>
          <p class="mt-1.5 max-w-[430px] text-[11px] leading-relaxed text-[#5B6573]">{{ t('discover.engineHint') }}</p>
        </div>
        <button class="btn-primary" :disabled="searching || !searchSelected.length" data-action="run-confirmed-search" @click="runSearch">
          <Search class="h-3.5 w-3.5" :stroke-width="1.75" />
          {{ searching ? t('discover.searching') : t('discover.searchSelected', { n: searchSelected.length }) }}
        </button>
      </div>
      <ul v-if="lastSearchMessages.length" class="mt-3 space-y-1 rounded-lg bg-[#F8FAFC] px-3 py-2 text-[12px] text-[#5B6573]">
        <li v-for="(msg, idx) in lastSearchMessages" :key="idx">{{ msg }}</li>
      </ul>
    </div>

    <div class="discover-filter-bar flex flex-wrap items-center justify-between gap-3 py-1">
      <div class="flex max-w-full flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" :aria-label="t('discover.sortAria')">
        <button
          v-for="chip in categoryChips"
          :key="chip.id"
          type="button"
          class="inline-flex shrink-0 cursor-pointer items-center rounded-full px-3 py-1.5 text-[12.5px] font-medium whitespace-nowrap transition-colors"
          :class="activeCategory === chip.id
            ? 'bg-black/[0.085] text-[#1D1D1F]'
            : 'bg-black/[0.035] text-[#6E6E73] hover:bg-black/[0.06] hover:text-[#1D1D1F]'"
          :aria-pressed="activeCategory === chip.id"
          @click="activeCategory = chip.id"
        >
          {{ chip.label }}
        </button>
      </div>
      <div class="flex flex-wrap items-center gap-2.5">
        <select
          :value="sortMode"
          class="h-8 cursor-pointer rounded-full bg-black/[0.04] px-3 text-[12px] text-[#6E6E73] outline-none transition-colors hover:text-[#1D1D1F] focus:ring-2 focus:ring-[#2E5FE0]/20"
          :aria-label="t('discover.sortAria')"
          @change="sortMode = ($event.target as HTMLSelectElement).value as DiscoverSortMode"
        >
          <option value="recommended">{{ t('discover.sortRecommended') }}</option>
          <option value="latest">{{ t('discover.sortLatest') }}</option>
          <option value="relevance">{{ t('discover.sortRelevance') }}</option>
        </select>
        <div class="inline-flex items-center gap-0.5 rounded-[10px] bg-black/[0.05] p-0.5" role="group" :aria-label="t('discover.viewModeAria')">
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] px-2.5 py-1 text-[12px] font-medium transition-colors"
            :class="viewMode === 'card' ? 'bg-white text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.06)]' : 'text-[#6E6E73] hover:text-[#1D1D1F]'"
            :aria-label="t('discover.cardViewAria')"
            :aria-pressed="viewMode === 'card'"
            data-action="set-card-view"
            @click="setViewMode('card')"
          >
            <Columns2 class="h-3.5 w-3.5" :stroke-width="1.75" />
            {{ t('discover.twoCol') }}
          </button>
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-[8px] px-2.5 py-1 text-[12px] font-medium transition-colors"
            :class="viewMode === 'list' ? 'bg-white text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.06)]' : 'text-[#6E6E73] hover:text-[#1D1D1F]'"
            :aria-label="t('discover.listViewAria')"
            :aria-pressed="viewMode === 'list'"
            data-action="set-list-view"
            @click="setViewMode('list')"
          >
            <Rows3 class="h-3.5 w-3.5" :stroke-width="1.75" />
            {{ t('discover.oneCol') }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="loading" class="rounded-[18px] bg-white py-16 text-center text-[13px] text-[#8A94A6] shadow-[0_1px_2px_rgba(15,23,42,0.04)]">{{ t('discover.loading') }}</div>

    <RecommendationCard
      v-if="!loading && items.length && featuredHotItem"
      :item="featuredHotItem"
      :time-label="timeLabelOf({ key: featuredHotItem.externalId, item: featuredHotItem })"
      :favorite-busy="favoriteBusyOf({ key: featuredHotItem.externalId, item: featuredHotItem })"
      featured
      @vote="onVote({ key: featuredHotItem.externalId, item: featuredHotItem }, $event)"
      @favorite="onFavorite({ key: featuredHotItem.externalId, item: featuredHotItem })"
      @track="onTrack({ key: featuredHotItem.externalId, item: featuredHotItem })"
      @open="onOpen({ key: featuredHotItem.externalId, item: featuredHotItem })"
    />

    <div
      v-if="!loading && items.length"
      :class="viewMode === 'card' ? 'columns-1 gap-3.5 md:columns-2 2xl:columns-3' : 'mx-auto max-w-[800px] space-y-3'"
    >
      <template v-for="entry in feedEntries" :key="entry.key">
        <RecommendationCard
          v-if="entry.item"
          :item="displayItemOf(entry)"
          :time-label="timeLabelOf(entry)"
          :favorite-busy="favoriteBusyOf(entry)"
          @vote="onVote(entry, $event)"
          @favorite="onFavorite(entry)"
          @track="onTrack(entry)"
          @open="onOpen(entry)"
        />
        <PlatformExploreCard
          v-else
          :platform="platformOf(entry)"
          :engine-label="searchEngineLabel"
          :busy="platformSearchingId !== null"
          :message="platformSearchMessages[platformOf(entry).id]"
          @keyword="openPlatformSearch"
          @home="openPlatformHome(platformOf(entry))"
          @public-search="searchPlatformPublic(platformOf(entry))"
        />
      </template>
    </div>

    <div v-if="!loading && items.length" class="mt-2">
      <div ref="feedSentinel" class="h-px w-full" aria-hidden="true"></div>
      <p v-if="!hasMore && loadingMore" class="py-8 text-center text-[12.5px] text-[#9AA4B4]">
        {{ t('discover.feedLoadingMore') }}
      </p>
      <div v-else-if="!hasMore && feedExhausted" class="py-8 text-center text-[13px] leading-[1.8] text-[#8A94A6]">
        <p>{{ t('discover.feedEndTitle') }}</p>
        <p class="text-[12px]">{{ t('discover.feedEndHint') }}</p>
        <button
          v-if="hasPermission"
          class="mt-2 text-[12.5px] text-[#3568D4] hover:underline disabled:opacity-50"
          data-action="feed-end-refresh"
          :disabled="refreshing"
          @click="refreshAll"
        >{{ refreshing ? t('discover.refreshing') : t('discover.feedEndRefresh') }}</button>
      </div>
    </div>

    <div
      v-if="bootstrapping && !loading && !items.length"
      class="flex flex-col items-center rounded-[18px] bg-white px-4 py-12 text-center"
      data-discovery-bootstrap
    >
      <RefreshCw class="h-5 w-5 animate-spin text-[#3568D4]" :stroke-width="1.9" />
      <p class="mt-3 text-[14px] font-medium text-[#202733]">{{ t('discover.bootstrapTitle') }}</p>
      <p class="mt-1.5 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[12.5px] text-[#5B6573]">
        <span data-discovery-bootstrap-stage>{{ bootstrapStageText }}</span>
        <span class="text-[#C4CDDA]">·</span>
        <span data-discovery-bootstrap-elapsed>{{ bootstrapElapsedText }}</span>
      </p>
      <p class="mt-1 max-w-md text-[12px] leading-[1.8] text-[#8A94A6]">{{ t('discover.bootstrapDesc') }}</p>
    </div>

    <div v-else-if="!loading && !items.length" class="rounded-[18px] bg-white px-6 py-10 text-center text-[13px] leading-[1.8] text-[#6E6E73]">
      <p class="mx-auto max-w-md">{{ emptyMessage }}</p>
      <div class="mt-5 flex flex-wrap justify-center gap-3">
        <button v-if="activeCategory !== 'all'" class="btn-secondary" @click="activeCategory = 'all'">{{ t('discover.viewAll') }}</button>
        <button v-if="hasPermission" class="btn-primary" :disabled="refreshing" data-action="empty-refresh" @click="refreshAll">{{ t('discover.refresh') }}</button>
        <button
          v-if="hasPermission && overview"
          class="btn-secondary"
          data-action="empty-open-following"
          @click="emit('openFollowing')"
        >{{ t('discover.manageSources') }}</button>
      </div>
      <div v-if="platformExplorations.length" class="mx-auto mt-8 grid max-w-[880px] gap-3 text-left md:grid-cols-2">
        <PlatformExploreCard
          v-for="platform in platformExplorations"
          :key="platform.id"
          class="!mb-0"
          :platform="platform"
          :engine-label="searchEngineLabel"
          :busy="platformSearchingId !== null"
          :message="platformSearchMessages[platform.id]"
          @keyword="openPlatformSearch"
          @home="openPlatformHome(platform)"
          @public-search="searchPlatformPublic(platform)"
        />
      </div>
    </div>
  </section>
</template>
