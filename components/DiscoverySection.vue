<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { RefreshCw, ThumbsUp, ThumbsDown, ExternalLink, Star, ChevronDown, Search, Columns2, Rows3, Compass, Bell } from 'lucide-vue-next';
import type {
  DiscoverCategoryId,
  DiscoveryOverview,
  DiscoverSortMode,
  DiscoverViewMode,
  FavoriteRecord,
  RecommendationRecord,
  SearchEngineId,
} from '../types';
import { discoveryService } from '../services/discoveryService';
import { requestCrawlPermissions } from '../services/permissionService';
import { openOriginalUrl, pushToast, refreshTick } from '../app/state';
import { trackPageInteractively } from '../utils/trackPage';
import { DISCOVER_CATEGORIES, classifyContentCategory } from '../analysis/categories';
import { decodeHtmlEntities } from '../analysis/contentParser';
import { getLocalDayStart } from '../utils/date';
import { t, type MessageKey } from '../i18n';

interface DisplayItem {
  externalId: string;
  url: string;
  title: string;
  summary: string;
  sourceTitle: string;
  sourceDomain: string;
  publishedAt: number;
  sourceType: 'rss' | 'search';
  matchedTopicTitle?: string;
  reasons: string[];
  relevance: number;
  discoveredAt: number;
  savedAt?: number;
  isFavorite: boolean;
  category: DiscoverCategoryId;
  original: RecommendationRecord | null;
}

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
const searchEngine = ref<SearchEngineId>('duckduckgo');
const searching = ref(false);
const lastSearchMessages = ref<string[]>([]);

const activeCategory = ref<CategoryFilter>('all');
const sortMode = ref<DiscoverSortMode>('recommended');
const favoriteBusy = ref<string[]>([]);

const viewMode = computed<DiscoverViewMode>(() => overview.value?.viewMode ?? 'card');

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

const interestSummaryText = computed(() => {
  const list = overview.value?.topInterests ?? [];
  if (!list.length) return '';
  const preview = list
    .slice(0, 3)
    .map((item) => `${item.title}（${item.confidence >= 0.95 ? t('discover.confUser') : item.confidence >= 0.65 ? t('discover.confHigh') : t('discover.confLow')}）`)
    .join('、');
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
defineExpose({ reload: load });
</script>

<template>
  <section class="space-y-6" :aria-label="t('discover.aria')">
    <div class="flex flex-wrap items-center justify-between gap-4">
      <div class="min-w-0 space-y-2">
        <p class="text-[14px] font-medium text-[#1E293B]" data-discovery-summary>{{ summaryText }}</p>
        <div v-if="overview" class="flex flex-wrap items-center gap-2 text-[12px] text-[#475569]">
          <span class="inline-flex items-center gap-1.5 rounded-md border border-[#E8EEF5] bg-white px-2.5 py-0.5">
            {{ t('discover.statToday') }} <strong class="font-semibold text-[#1E293B]" data-discovery-stat="today">{{ overview.stats.discoveredToday }}</strong>
          </span>
          <span class="inline-flex items-center gap-1.5 rounded-md border border-[#E8EEF5] bg-white px-2.5 py-0.5">
            {{ t('discover.statFeatured') }} <strong class="font-semibold text-[#1E293B]" data-discovery-stat="featured">{{ overview.stats.featuredCount }}</strong>
          </span>
          <span class="inline-flex items-center gap-1.5 rounded-md border border-[#E8EEF5] bg-white px-2.5 py-0.5">
            {{ t('discover.statFresh') }} <strong class="font-semibold text-[#1E293B]" data-discovery-stat="fresh">{{ overview.stats.freshCount }}</strong>
          </span>
          <span class="inline-flex items-center gap-1.5 rounded-md border border-[#E8EEF5] bg-white px-2.5 py-0.5">
            {{ t('discover.statUnread') }} <strong class="font-semibold text-[#1E293B]" data-discovery-stat="updates">{{ overview.stats.unreadUpdates }}</strong>
          </span>
        </div>
      </div>
      <div v-if="hasPermission" class="flex flex-wrap items-center gap-2.5">
        <button class="btn-secondary" :disabled="refreshing" data-action="open-search-panel" @click="openSearchPanel">
          <Search class="h-3.5 w-3.5" :stroke-width="1.75" />
          {{ t('discover.searchMore') }}
        </button>
        <button class="btn-primary" :disabled="refreshing" data-action="refresh-discovery" @click="refreshAll">
          <RefreshCw class="h-3.5 w-3.5" :stroke-width="1.75" :class="{ 'animate-spin': refreshing }" />
          {{ refreshing ? t('discover.refreshing') : t('discover.refresh') }}
        </button>
      </div>
    </div>

    <div
      v-if="overview?.latestUnreadUpdate && overview.stats.unreadUpdates > 0"
      class="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#D8E6F7] bg-[#EBF3FE] px-4 py-3"
      data-update-hint
    >
      <span class="min-w-0 flex-1 truncate text-[13px] text-[#1E293B]">{{ t('discover.unreadHint', { n: overview.stats.unreadUpdates, title: overview.latestUnreadUpdate.title }) }}</span>
      <button class="btn-secondary !h-7 !px-2.5 !text-[12px]" @click="emit('openFollowing')">{{ t('discover.view') }}</button>
    </div>

    <div v-if="overview?.topInterests?.length" class="rounded-[10px] border border-[#E8EEF5] bg-white px-4 py-3 text-[12px] text-[#475569]">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <p class="flex min-w-0 flex-1 items-center gap-2">
          <Compass class="h-3.5 w-3.5 shrink-0 text-[#3B6EC9]" :stroke-width="1.75" />
          <span class="truncate">{{ interestSummaryText }}</span>
        </p>
        <button class="btn-secondary !h-7 shrink-0 !px-2.5 !text-[12px]" :aria-expanded="showInterestDetail" data-action="toggle-interest-confidence" @click="showInterestDetail = !showInterestDetail">
          {{ showInterestDetail ? t('discover.collapse') : t('discover.adjustInterests') }}
          <ChevronDown class="h-3 w-3 transition-transform" :class="{ 'rotate-180': showInterestDetail }" />
        </button>
      </div>
      <div v-if="showInterestDetail" class="mt-3 border-t border-[#E8EEF5] pt-2.5">
        <p class="pb-2 text-[12px] text-[#64748B]">{{ t('discover.interestDetailHint') }}</p>
        <div class="divide-y divide-[#EEF3F8]">
          <div v-for="topic in overview.topInterests" :key="topic.key" class="flex flex-wrap items-center justify-between gap-3 py-2" :title="topic.evidence">
            <div class="min-w-0">
              <span class="text-[13px] font-medium text-[#1E293B]">{{ topic.title }}</span>
              <span class="ml-2 text-[12px] text-[#64748B]">
                {{ topic.confidence >= 0.95 ? t('discover.confUserFull') : topic.confidence >= 0.65 ? t('discover.confHigh') : t('discover.confLow') }} · {{ topic.evidence }}
              </span>
            </div>
            <button
              class="btn-secondary shrink-0 !h-7 !px-2.5 !text-[12px]"
              :disabled="interestBusy"
              :aria-label="t('discover.reduceInterestAria', { title: topic.title })"
              @click="toggleInterestBlock(topic)"
            >{{ t('discover.reduce') }}</button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="showSearchPanel" class="rounded-[12px] border border-[#D8E6F7] bg-white p-5 shadow-sm" role="region" :aria-label="t('discover.searchPanelAria')">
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
        <label class="flex items-center gap-2 text-[12px] text-[#475569]">
          {{ t('discover.searchSource') }}
          <select v-model="searchEngine" class="input !w-auto !min-h-8 !py-1 !text-[12px]" :aria-label="t('discover.searchSourceAria')">
            <option value="duckduckgo">DuckDuckGo</option>
            <option value="bing">Bing</option>
          </select>
        </label>
        <button class="btn-primary" :disabled="searching || !searchSelected.length" data-action="run-confirmed-search" @click="runSearch">
          <Search class="h-3.5 w-3.5" :stroke-width="1.75" />
          {{ searching ? t('discover.searching') : t('discover.searchSelected', { n: searchSelected.length }) }}
        </button>
      </div>
      <ul v-if="lastSearchMessages.length" class="mt-3 space-y-1 rounded-lg bg-[#F8FAFC] px-3 py-2 text-[12px] text-[#475569]">
        <li v-for="(msg, idx) in lastSearchMessages" :key="idx">{{ msg }}</li>
      </ul>
    </div>

    <div class="flex flex-wrap items-center justify-between gap-4 border-y border-[#E8EEF5] py-3">
      <div class="flex flex-wrap items-center gap-2" role="group" :aria-label="t('discover.sortAria')">
        <button
          v-for="chip in categoryChips"
          :key="chip.id"
          type="button"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[12px] font-medium transition-colors duration-120"
          :class="activeCategory === chip.id ? 'border-[#3B6EC9] bg-[#3B6EC9] text-white' : 'border-[#D6E0EC] bg-white text-[#475569] hover:border-[#B4C5DB] hover:bg-[#F3F6FB]'"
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
          class="input !w-auto !min-h-8 !py-1 !text-[12px]"
          :aria-label="t('discover.sortAria')"
          @change="sortMode = ($event.target as HTMLSelectElement).value as DiscoverSortMode"
        >
          <option value="recommended">{{ t('discover.sortRecommended') }}</option>
          <option value="latest">{{ t('discover.sortLatest') }}</option>
          <option value="relevance">{{ t('discover.sortRelevance') }}</option>
        </select>
        <div class="inline-flex items-center rounded-lg bg-[#EDF2F8] p-1" role="group" :aria-label="t('discover.viewModeAria')">
          <button
            type="button"
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-all"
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
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium transition-all"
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

    <div v-if="loading" class="rounded-[12px] border border-[#E8EEF5] bg-white py-16 text-center text-[13px] text-[#64748B]">{{ t('discover.loading') }}</div>

    <div
      v-else-if="items.length"
      :class="viewMode === 'card' ? 'grid grid-cols-1 gap-5 md:grid-cols-2' : 'max-w-[880px] space-y-4'"
    >
      <article
        v-for="item in items"
        :key="item.externalId"
        class="flex flex-col justify-between rounded-[12px] border border-[#E8EEF5] bg-white p-5 transition-colors duration-150 hover:border-[#CFE0F8]"
        data-recommendation-card
        :data-source-type="item.sourceType"
        :data-content-category="item.category"
      >
        <div class="min-w-0">
          <div class="flex items-center justify-between gap-3">
            <p class="truncate text-[12px] text-[#64748B]">{{ item.sourceTitle || item.sourceDomain }} · {{ formatTimeLabel(item) }}</p>
            <span class="tag-muted shrink-0">{{ categoryLabel(item.category) }}</span>
          </div>

          <button
            class="article-title mt-2.5 block w-full text-left transition-colors duration-120 hover:text-[#3B6EC9]"
            :title="item.title"
            data-action="title-open"
            @click="openOriginalUrl(item.url)"
          >{{ item.title }}</button>

          <p v-if="item.summary" class="mt-2 line-clamp-3 text-[14px] leading-[1.8] text-[#475569]">{{ item.summary }}</p>

          <p class="mt-3.5 rounded-[8px] bg-[#F4F7FC] px-3 py-2 text-[12px] leading-[1.7] text-[#475569]" data-natural-reason>
            <span class="font-medium text-[#2F5CB0]">{{ t('discover.reasonLabel') }}</span>{{ item.reasons[0] ?? t('discover.reasonFallback') }}
          </p>
        </div>

        <div class="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#EEF3F8] pt-3.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <template v-if="item.original">
              <button
                type="button"
                class="inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-[12px] font-medium transition-colors"
                :class="item.original.feedback === 'up' ? 'border-[#BFD2EB] bg-[#EBF3FE] text-[#2F5CB0]' : 'border-[#E8EEF5] bg-white text-[#475569] hover:border-[#D6E0EC] hover:bg-[#F3F6FB]'"
                :title="t('discover.voteUpTitle')"
                :aria-label="t('discover.voteUpAria', { title: item.title })"
                :aria-pressed="item.original.feedback === 'up'"
                data-action="vote-up"
                @click="vote(item, 'up')"
              >
                <ThumbsUp class="h-3.5 w-3.5" :stroke-width="1.75" />
                {{ t('insightCard.helpfulShort') }}
              </button>
              <button
                type="button"
                class="btn-icon !h-8 !w-8 !border-[#E8EEF5]"
                :class="{ '!border-[#BFD2EB] !bg-[#EBF3FE] !text-[#2F5CB0]': item.original.feedback === 'down' }"
                :title="t('discover.voteDownTitle')"
                :aria-label="t('discover.voteDownAria', { title: item.title })"
                :aria-pressed="item.original.feedback === 'down'"
                data-action="vote-down"
                @click="vote(item, 'down')"
              >
                <ThumbsDown class="h-3.5 w-3.5" :stroke-width="1.75" />
              </button>
            </template>
            <button
              type="button"
              class="inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-[12px] font-medium transition-colors disabled:opacity-50"
              :class="item.isFavorite ? 'border-[#BFD2EB] bg-[#EBF3FE] text-[#2F5CB0]' : 'border-[#E8EEF5] bg-white text-[#475569] hover:border-[#D6E0EC] hover:bg-[#F3F6FB]'"
              :disabled="favoriteBusy.includes(item.externalId)"
              :title="item.isFavorite ? t('discover.unfavorite') : t('discover.favorite')"
              :aria-label="item.isFavorite ? t('discover.unfavoriteAria', { title: item.title }) : t('discover.favoriteAria', { title: item.title })"
              :aria-pressed="item.isFavorite"
              :data-favorite="item.isFavorite ? 'true' : 'false'"
              data-action="toggle-favorite"
              @click="toggleFavorite(item)"
            >
              <Star class="h-3.5 w-3.5" :stroke-width="1.75" :fill="item.isFavorite ? 'currentColor' : 'none'" />
              {{ item.isFavorite ? t('discover.favorited') : t('discover.favorite') }}
            </button>
            <button
              type="button"
              class="btn-secondary !h-8 !px-2.5 !text-[12px]"
              :title="t('discover.trackTitle')"
              :aria-label="t('discover.trackAria', { title: item.title })"
              data-action="follow-recommendation"
              @click="trackRec(item.url)"
            >
              <Bell class="h-3.5 w-3.5" :stroke-width="1.75" />
              {{ t('discover.track') }}
            </button>
          </div>

          <button
            type="button"
            class="btn-soft !h-8 !text-[12px]"
            :aria-label="t('discover.readAria', { title: item.title })"
            data-action="read-recommendation"
            @click="openOriginalUrl(item.url)"
          >
            {{ t('discover.read') }}
            <ExternalLink class="h-3 w-3" :stroke-width="1.75" />
          </button>
        </div>
      </article>
    </div>

    <div v-else class="rounded-[12px] border border-dashed border-[#D6E0EC] bg-white py-14 text-center text-[14px] leading-[1.8] text-[#475569]">
      <p class="mx-auto max-w-md px-4">{{ emptyMessage }}</p>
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
    </div>
  </section>
</template>
