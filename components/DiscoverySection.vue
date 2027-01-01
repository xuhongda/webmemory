<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { RefreshCw, ChevronDown, Search, Columns2, Rows3, Compass } from 'lucide-vue-next';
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
import { discoveryService } from '../services/discoveryService';
import { requestCrawlPermissions } from '../services/permissionService';
import { openOriginalUrl, pushToast, refreshTick } from '../app/state';
import { getRecommendedSearchEngine, getSearchEngineLabel } from '../utils/searchEngines';
import { trackPageInteractively } from '../utils/trackPage';
import { DISCOVER_CATEGORIES, classifyContentCategory } from '../analysis/categories';
import { decodeHtmlEntities } from '../analysis/contentParser';
import { getLocalDayStart } from '../utils/date';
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
const showInterestDetail = ref(false);
const interestBusy = ref(false);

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
 * 滚动即续：首屏 12 条，快滑到底时自动再续 12 条，全程不需要用户选“看多少”。
 * 池子见底就自然收尾，不无限供给。
 */
const FEED_PAGE_SIZE = 12;
const visibleCount = ref(FEED_PAGE_SIZE);
const feedSentinel = ref<HTMLElement | null>(null);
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
    original: null,
  };
}

const recommendationItems = computed<DisplayItem[]>(() => {
  const current = overview.value;
  if (!current) return [];
  const favoriteIds = new Set(current.favorites.map((fav) => fav.externalId));
  return current.recommendations.map((rec) => toDisplayFromRecommendation(rec, favoriteIds.has(rec.externalId)));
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
  return t('discover.summaryCount', { n: items.value.length });
});

type FeedEntry = { key: string; item?: DisplayItem; platform?: PlatformExploration };

const visibleItems = computed(() => items.value.slice(0, visibleCount.value));

watch([activeCategory, sortMode], () => {
  visibleCount.value = FEED_PAGE_SIZE;
});

function revealMore(): void {
  if (!hasMore.value) return;
  visibleCount.value = Math.min(items.value.length, visibleCount.value + FEED_PAGE_SIZE);
}

let fillFrame = 0;

/** 哨兵进入“视口下方 600px”就续一批；页面不够长时继续补齐，直到哨兵离开缓冲带或池子见底。 */
function fillViewport(): void {
  if (fillFrame) return;
  fillFrame = requestAnimationFrame(() => {
    fillFrame = 0;
    const el = feedSentinel.value;
    if (!el || !hasMore.value) return;
    if (el.getBoundingClientRect().top <= window.innerHeight + 600) {
      revealMore();
      fillViewport();
    }
  });
}

function onFeedScroll(): void {
  fillViewport();
}

watch(visibleCount, () => fillViewport());
watch(feedSentinel, () => fillViewport());

// 常访平台探索不再单列一整块，而是按间隔插进瀑布流，和内容卡共用一套卡片语言。
const feedEntries = computed<FeedEntry[]>(() => {
  const list = visibleItems.value;
  if (!list.length) return [];
  const platforms = platformExplorations.value;
  if (!platforms.length) {
    return list.map((item) => ({ key: `item-${item.externalId}`, item }));
  }
  const entries: FeedEntry[] = [];
  const gap = Math.max(3, Math.ceil(list.length / (platforms.length + 1)));
  let next = 0;
  list.forEach((item, index) => {
    entries.push({ key: `item-${item.externalId}`, item });
    const platform = platforms[next];
    if (platform && (index + 1) % gap === 0) {
      entries.push({ key: `platform-${platform.id}`, platform });
      next += 1;
    }
  });
  for (let platform = platforms[next]; platform !== undefined; platform = platforms[next]) {
    entries.push({ key: `platform-${platform.id}`, platform });
    next += 1;
  }
  return entries;
});

function displayItemOf(entry: FeedEntry): DisplayItem {
  return entry.item as DisplayItem;
}

function platformOf(entry: FeedEntry): PlatformExploration {
  return entry.platform as PlatformExploration;
}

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

const interestSummaryText = computed(() => {
  const list = overview.value?.topInterests ?? [];
  if (!list.length) return '';
  const preview = list.slice(0, 3).map((item) => item.title).join('、');
  return t('discover.interestPrefix', { list: preview });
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
    return t('discover.emptyNoFeeds');
  }
  return t('discover.emptyDefault');
});

let loadToken = 0;

async function load() {
  const token = ++loadToken;
  try {
    const next = await discoveryService.getOverview();
    if (token !== loadToken) return;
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

async function toggleInterestBlock(item: { key: string; title: string }) {
  if (!overview.value || interestBusy.value) return;
  interestBusy.value = true;
  try {
    if (item.key.startsWith('custom_')) {
      await discoveryService.updatePreferences({
        customInterests: overview.value.customInterests.filter((c) => c !== item.title),
      });
    } else {
      const blocked = overview.value.blockedTopicKeys.includes(item.key);
      await discoveryService.updatePreferences({
        blockedTopicKeys: blocked
          ? overview.value.blockedTopicKeys.filter((k) => k !== item.key)
          : [...overview.value.blockedTopicKeys, item.key],
      });
    }
    await load();
    emit('changed');
  } catch (err) {
    pushToast('error', err instanceof Error ? err.message : String(err));
  } finally {
    interestBusy.value = false;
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
  const current = overview.value;
  if (props.hasPermission && current && current.feeds.length > 0 && current.stats.totalStored === 0) {
    try {
      await discoveryService.refreshFeedsAndScore(6, { discoverSources: false, force: false });
      await load();
    } catch {
      // 保留手动刷新入口
    }
  }
});

onUnmounted(() => {
  window.removeEventListener('scroll', onFeedScroll);
  window.removeEventListener('resize', onFeedScroll);
  if (fillFrame) cancelAnimationFrame(fillFrame);
});
defineExpose({ reload: load });
</script>

<template>
  <section class="space-y-5" :aria-label="t('discover.aria')">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <p class="text-[17px] font-semibold tracking-[-0.01em] text-[#0F172A]" data-discovery-summary>{{ summaryText }}</p>
        <p v-if="overview" class="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[#94A3B8]">
          <span>{{ t('discover.statToday') }} <strong class="font-semibold tabular-nums text-[#475569]" data-discovery-stat="today">{{ overview.stats.discoveredToday }}</strong></span>
          <span class="text-[#DDE5EE]">·</span>
          <span>{{ t('discover.statFeatured') }} <strong class="font-semibold tabular-nums text-[#475569]" data-discovery-stat="featured">{{ overview.stats.featuredCount }}</strong></span>
          <span class="text-[#DDE5EE]">·</span>
          <span>{{ t('discover.statFresh') }} <strong class="font-semibold tabular-nums text-[#475569]" data-discovery-stat="fresh">{{ overview.stats.freshCount }}</strong></span>
          <span class="text-[#DDE5EE]">·</span>
          <span>{{ t('discover.statUnread') }} <strong class="font-semibold tabular-nums text-[#475569]" data-discovery-stat="updates">{{ overview.stats.unreadUpdates }}</strong></span>
        </p>
      </div>
      <div v-if="hasPermission" class="flex items-center gap-2">
        <button
          class="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#64748B] transition-colors hover:bg-white hover:text-[#1E293B] hover:shadow-sm"
          :title="t('discover.searchMore')"
          :aria-label="t('discover.searchMore')"
          data-action="open-search-panel"
          @click="openSearchPanel"
        >
          <Search class="h-4 w-4" :stroke-width="1.9" />
        </button>
        <button class="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#1E293B] px-4 text-[13px] font-medium text-white shadow-[0_4px_14px_rgba(15,23,42,0.16)] transition-colors hover:bg-[#0F172A] disabled:opacity-60" :disabled="refreshing" data-action="refresh-discovery" @click="refreshAll">
          <RefreshCw class="h-3.5 w-3.5" :stroke-width="2" :class="{ 'animate-spin': refreshing }" />
          {{ refreshing ? t('discover.refreshing') : t('discover.refresh') }}
        </button>
      </div>
    </div>

    <div
      v-if="overview?.latestUnreadUpdate && overview.stats.unreadUpdates > 0"
      class="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[#F1F6FE] px-3.5 py-2.5"
      data-update-hint
    >
      <span class="min-w-0 flex-1 truncate text-[12.5px] text-[#41567A]">{{ t('discover.unreadHint', { n: overview.stats.unreadUpdates, title: overview.latestUnreadUpdate.title }) }}</span>
      <button class="shrink-0 rounded-full px-2.5 py-1 text-[12px] font-medium text-[#2F5CB0] transition-colors hover:bg-white" @click="emit('openFollowing')">{{ t('discover.view') }}</button>
    </div>

    <div v-if="overview?.topInterests?.length" class="flex flex-wrap items-center justify-between gap-2">
      <p class="flex min-w-0 flex-1 items-center gap-1.5 text-[12px] text-[#94A3B8]">
        <Compass class="h-3.5 w-3.5 shrink-0 text-[#3B6EC9]" :stroke-width="1.75" />
        <span class="truncate">{{ interestSummaryText }}</span>
      </p>
      <button
        class="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-[12px] font-medium text-[#3B6EC9] transition-colors hover:bg-white"
        :aria-expanded="showInterestDetail"
        data-action="toggle-interest-confidence"
        @click="showInterestDetail = !showInterestDetail"
      >
        {{ showInterestDetail ? t('discover.collapse') : t('discover.adjustInterests') }}
        <ChevronDown class="h-3 w-3 transition-transform" :class="{ 'rotate-180': showInterestDetail }" />
      </button>
    </div>
    <div v-if="showInterestDetail && overview?.topInterests?.length" class="rounded-[18px] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ring-1 ring-slate-900/[0.04]">
      <p class="pb-1 text-[12px] text-[#94A3B8]">{{ t('discover.interestDetailHint') }}</p>
      <div class="divide-y divide-[#F1F5F9]">
        <div v-for="topic in overview.topInterests" :key="topic.key" class="flex flex-wrap items-center justify-between gap-3 py-2" :title="topic.evidence">
          <div class="min-w-0">
            <span class="text-[13px] font-medium text-[#1E293B]">{{ topic.title }}</span>
            <span class="ml-2 text-[11.5px] text-[#94A3B8]">{{ topic.evidence }}</span>
          </div>
          <button
            class="shrink-0 rounded-full px-2.5 py-1 text-[12px] font-medium text-[#64748B] transition-colors hover:bg-[#F4F7FB] hover:text-[#1E293B] disabled:opacity-50"
            :disabled="interestBusy"
            :aria-label="t('discover.reduceInterestAria', { title: topic.title })"
            @click="toggleInterestBlock(topic)"
          >{{ t('discover.reduce') }}</button>
        </div>
      </div>
    </div>

    <div v-if="showSearchPanel" class="rounded-[18px] bg-white p-5 shadow-[0_2px_12px_rgba(15,23,42,0.06)] ring-1 ring-slate-900/[0.04]" role="region" :aria-label="t('discover.searchPanelAria')">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h3 class="text-[15px] font-semibold text-[#1E293B]">{{ t('discover.searchPanelTitle') }}</h3>
          <p class="mt-1 text-[12px] text-[#475569]">{{ t('discover.searchPanelDesc') }}</p>
        </div>
        <button class="btn-secondary !h-7 !px-2.5 !text-[12px]" @click="showSearchPanel = false">{{ t('common.close') }}</button>
      </div>
      <div class="mt-4 flex flex-wrap gap-2">
        <label
          v-for="q in overview?.suggestedQueries ?? []"
          :key="q"
          class="inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-[12px] transition-colors"
          :class="searchSelected.includes(q) ? 'border-[#BFD2EB] bg-[#F4F8FE] text-[#1E293B]' : 'border-[#E8EEF5] bg-white text-[#475569] hover:border-[#D6E0EC]'"
        >
          <input v-model="searchSelected" type="checkbox" :value="q" class="accent-[#3B6EC9]" />{{ q }}
        </label>
        <span v-if="!overview?.suggestedQueries.length" class="text-[12px] text-[#64748B]">{{ t('discover.noSuggestedQueries') }}</span>
      </div>
      <div class="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#EEF3F8] pt-4">
        <div class="min-w-0">
          <label class="flex items-center gap-2 text-[12px] text-[#475569]">
            {{ t('discover.searchSource') }}
            <select v-model="searchEngine" class="input !w-auto !min-h-8 !py-1 !text-[12px]" :aria-label="t('discover.searchSourceAria')">
              <option value="baidu">百度（中文内容）</option>
              <option value="bing">必应（技术资料）</option>
              <option value="duckduckgo">DuckDuckGo（海外网络）</option>
            </select>
          </label>
          <p class="mt-1.5 max-w-[430px] text-[11px] leading-relaxed text-[#64748B]">{{ t('discover.engineHint') }}</p>
        </div>
        <button class="btn-primary" :disabled="searching || !searchSelected.length" data-action="run-confirmed-search" @click="runSearch">
          <Search class="h-3.5 w-3.5" :stroke-width="1.75" />
          {{ searching ? t('discover.searching') : t('discover.searchSelected', { n: searchSelected.length }) }}
        </button>
      </div>
      <ul v-if="lastSearchMessages.length" class="mt-3 space-y-1 rounded-lg bg-[#F8FAFC] px-3 py-2 text-[12px] text-[#475569]">
        <li v-for="(msg, idx) in lastSearchMessages" :key="idx">{{ msg }}</li>
      </ul>
    </div>

    <div class="sticky top-14 z-10 -mx-1 flex flex-wrap items-center justify-between gap-3 bg-[#FAFBFD]/88 px-1 py-2 backdrop-blur-md">
      <div class="flex max-w-full flex-1 items-center gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" :aria-label="t('discover.sortAria')">
        <button
          v-for="chip in categoryChips"
          :key="chip.id"
          type="button"
          class="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-medium transition-colors duration-150"
          :class="activeCategory === chip.id ? 'bg-[#1E293B] text-white shadow-[0_2px_8px_rgba(15,23,42,0.16)]' : 'text-[#64748B] hover:bg-white hover:text-[#1E293B]'"
          :aria-pressed="activeCategory === chip.id"
          :data-category="chip.id"
          @click="activeCategory = chip.id"
        >
          {{ chip.label }}
          <span class="text-[11px]" :class="activeCategory === chip.id ? 'text-white/85' : 'text-[#64748B]'">{{ chip.count }}</span>
        </button>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <select
          :value="sortMode"
          class="h-8 cursor-pointer rounded-full bg-white/70 px-2.5 text-[12px] text-[#64748B] ring-1 ring-[#E6EBF2] transition-colors hover:text-[#1E293B] focus:outline-none focus:ring-[#CBD5E1]"
          :aria-label="t('discover.sortAria')"
          @change="sortMode = ($event.target as HTMLSelectElement).value as DiscoverSortMode"
        >
          <option value="recommended">{{ t('discover.sortRecommended') }}</option>
          <option value="latest">{{ t('discover.sortLatest') }}</option>
          <option value="relevance">{{ t('discover.sortRelevance') }}</option>
        </select>
        <div class="inline-flex items-center rounded-full bg-[#EEF2F7] p-0.5" role="group" :aria-label="t('discover.viewModeAria')">
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium transition-all"
            :class="viewMode === 'card' ? 'bg-white text-[#1E293B] shadow-sm' : 'text-[#64748B] hover:text-[#1E293B]'"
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
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium transition-all"
            :class="viewMode === 'list' ? 'bg-white text-[#1E293B] shadow-sm' : 'text-[#64748B] hover:text-[#1E293B]'"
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

    <div v-if="loading" class="rounded-[18px] bg-white py-16 text-center text-[13px] text-[#94A3B8] shadow-[0_1px_2px_rgba(15,23,42,0.04)]">{{ t('discover.loading') }}</div>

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
      <p v-if="!hasMore" class="py-8 text-center text-[13px] leading-[1.8] text-[#94A3B8]">
        {{ t('discover.feedEndTitle') }}<br />
        <span class="text-[12px]">{{ t('discover.feedEndHint') }}</span>
      </p>
    </div>

    <div v-if="!loading && !items.length" class="rounded-[18px] border border-dashed border-[#DDE5EE] bg-white/60 px-4 py-14 text-center text-[14px] leading-[1.8] text-[#64748B]">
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
