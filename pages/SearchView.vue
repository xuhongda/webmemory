<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Search, FilterX, ChevronLeft, ChevronRight, Sparkles, Clock } from 'lucide-vue-next';
import type { HistoryRecord } from '../types';
import { historyService } from '../services/historyService';
import { historySearchService, type SearchHistoryRecord } from '../search/searchService';
import { onDataChanged, GLOBAL_SEARCH_EVENT } from '../utils/events';
import { pushToast, refreshTick } from '../app/state';
import { t } from '../i18n';
import HistoryList from '../components/HistoryList.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import TopBar from '../components/TopBar.vue';

const route = useRoute();
const router = useRouter();
const keyword = ref(String(route.query.q ?? ''));
const appliedKeyword = ref(keyword.value);
const domainFilter = ref('');
const startDate = ref('');
const endDate = ref('');
const sortBy = ref<'relevance' | 'lastVisitTime' | 'visitCount'>('relevance');
const domains = ref<string[]>([]);
const results = ref<SearchHistoryRecord[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(30);
const elapsedMs = ref(0);
const loading = ref(true);
const indexProgress = ref(0);
const indexing = ref(false);
const indexCount = ref(0);
const error = ref('');
const deleteTarget = ref<HistoryRecord | null>(null);
const deleting = ref(false);
let requestId = 0;
let rebuildTimer: ReturnType<typeof setTimeout> | null = null;
let unsubscribe: (() => void) | null = null;

async function rebuildIndex() {
  if (indexing.value) return;
  indexing.value = true;
  indexProgress.value = 0;
  try {
    await historySearchService.buildIndex(true, (percent) => {
      indexProgress.value = percent;
    });
    indexCount.value = historySearchService.size;
  } catch (err) {
    pushToast('error', t('search.indexFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    indexing.value = false;
  }
}

async function runSearch() {
  const current = ++requestId;
  loading.value = true;
  error.value = '';
  try {
    if (keyword.value.trim() && !historySearchService.isReady) {
      await rebuildIndex();
    }
    const result = await historySearchService.search(
      {
        query: appliedKeyword.value,
        domain: domainFilter.value || undefined,
        startDate: startDate.value,
        endDate: endDate.value,
        sortBy: sortBy.value,
      },
      { offset: (page.value - 1) * pageSize.value, limit: pageSize.value },
    );
    if (current !== requestId) return;
    results.value = result.items;
    total.value = result.total;
    elapsedMs.value = result.elapsedMs;
    indexCount.value = historySearchService.size;
  } catch (err) {
    if (current === requestId) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (current === requestId) loading.value = false;
  }
}

function submitSearch(value = keyword.value) {
  keyword.value = value;
  appliedKeyword.value = value.trim();
  sortBy.value = appliedKeyword.value ? 'relevance' : 'lastVisitTime';
  page.value = 1;
  void router.replace({ path: '/search', query: appliedKeyword.value ? { q: appliedKeyword.value } : {} });
  void runSearch();
}

function onGlobalSearch(event: Event) {
  const value = (event as CustomEvent<string>).detail;
  if (typeof value === 'string') submitSearch(value);
}

function resetFilters() {
  keyword.value = '';
  appliedKeyword.value = '';
  domainFilter.value = '';
  startDate.value = '';
  endDate.value = '';
  sortBy.value = 'relevance';
  page.value = 1;
  void router.replace({ path: '/search', query: {} });
  void runSearch();
}

async function confirmDelete() {
  if (!deleteTarget.value?.id) return;
  deleting.value = true;
  try {
    const [snapshot] = await historyService.getByIds([deleteTarget.value.id]);
    await historyService.deleteByIds([deleteTarget.value.id]);
    deleteTarget.value = null;
    pushToast('success', t('search.deletedOne'), 8000, snapshot
      ? { label: t('common.undo'), run: async () => { await historyService.restoreRecords([snapshot]); await rebuildIndex(); await runSearch(); } }
      : undefined);
    await rebuildIndex();
    await runSearch();
  } catch (err) {
    pushToast('error', t('search.deleteFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    deleting.value = false;
  }
}

watch([domainFilter, startDate, endDate, sortBy, pageSize], () => {
  page.value = 1;
  void runSearch();
});
watch(page, runSearch);
watch(
  () => route.query.q,
  (value) => {
    const next = String(value ?? '');
    if (next !== keyword.value) {
      keyword.value = next;
      appliedKeyword.value = next;
      page.value = 1;
      void runSearch();
    }
  },
);
watch(refreshTick, () => {
  scheduleIndexRefresh();
});

function scheduleIndexRefresh() {
  if (rebuildTimer) clearTimeout(rebuildTimer);
  rebuildTimer = setTimeout(async () => {
    await rebuildIndex();
    void runSearch();
    domains.value = await historyService.getDomains();
  }, 900);
}

onMounted(() => {
  appliedKeyword.value = keyword.value;
  void (async () => {
    domains.value = await historyService.getDomains();
    await rebuildIndex();
    await runSearch();
  })();
  unsubscribe = onDataChanged(scheduleIndexRefresh);
  window.addEventListener(GLOBAL_SEARCH_EVENT, onGlobalSearch);
});

onUnmounted(() => {
  requestId += 1;
  unsubscribe?.();
  window.removeEventListener(GLOBAL_SEARCH_EVENT, onGlobalSearch);
  if (rebuildTimer) clearTimeout(rebuildTimer);
});
</script>

<template>
  <div class="space-y-5">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <h1 class="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#1D1D1F]">{{ t('search.title') }}</h1>
        <p class="mt-2 text-[13px] leading-[1.6] text-[#86868B]">{{ t('search.subtitle') }}</p>
      </div>
      <div class="flex flex-wrap items-center justify-end gap-2.5">
        <button class="btn-secondary" :disabled="indexing" :title="t('search.reindexTitle')" @click="rebuildIndex().then(runSearch)">
          <Sparkles class="h-3.5 w-3.5" :class="indexing ? 'animate-spin' : ''" />
          {{ indexing ? t('search.indexing', { p: indexProgress }) : t('search.indexed', { n: indexCount }) }}
        </button>
        <TopBar />
      </div>
    </div>

    <div class="card space-y-4 p-5">
      <form class="flex gap-2.5" @submit.prevent="submitSearch()">
        <div class="relative flex-1">
          <Search class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input v-model="keyword" type="search" class="input w-full pl-10" :placeholder="t('search.placeholder')" :aria-label="t('search.aria')" />
        </div>
        <button type="submit" class="btn-secondary px-6">{{ t('search.submit') }}</button>
      </form>

      <div class="flex flex-wrap items-end gap-3">
        <label class="flex min-w-44 flex-1 flex-col gap-1.5 text-xs font-medium text-slate-600">
          {{ t('search.domainLabel') }}
          <select v-model="domainFilter" class="input">
            <option value="">{{ t('search.allDomains') }}</option>
            <option v-for="domain in domains" :key="domain" :value="domain">{{ domain }}</option>
          </select>
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
          {{ t('search.startDate') }}
          <input v-model="startDate" type="date" class="input" :max="endDate || undefined" />
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
          {{ t('search.endDate') }}
          <input v-model="endDate" type="date" class="input" :min="startDate || undefined" />
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
          {{ t('search.sortLabel') }}
          <select v-model="sortBy" class="input">
            <option value="relevance">{{ t('search.sortRelevance') }}</option>
            <option value="lastVisitTime">{{ t('search.sortLastVisit') }}</option>
            <option value="visitCount">{{ t('search.sortVisitCount') }}</option>
          </select>
        </label>
        <button class="btn-secondary" @click="resetFilters"><FilterX class="h-4 w-4" />{{ t('search.clearFilters') }}</button>
      </div>
      <div v-if="indexing" class="h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div class="h-full rounded-full bg-[#1D1D1F] transition-all" :style="{ width: `${Math.max(8, indexProgress)}%` }" />
      </div>
    </div>

    <div class="card overflow-hidden">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3 text-xs text-slate-500">
        <span>{{ t('search.foundCount', { n: total }) }}</span>
        <span class="flex items-center gap-1"><Clock class="h-3.5 w-3.5" />{{ t('search.elapsed', { ms: elapsedMs.toFixed(1) }) }}</span>
      </div>
      <div v-if="error" class="bg-[#F2F4F7] px-5 py-3 text-sm text-red-700">{{ error }} <button class="ml-2 underline" @click="runSearch">{{ t('common.retry') }}</button></div>
      <HistoryList
        :records="results"
        :highlight-query="appliedKeyword"
        :empty-text="loading ? t('search.loading') : appliedKeyword ? t('search.noKeywordMatch', { kw: appliedKeyword }) : t('search.emptyFiltered')"
        @delete="deleteTarget = $event"
      />
      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
        <div class="flex items-center gap-2">
          {{ t('common.perPage') }}
          <select v-model.number="pageSize" class="rounded-lg border border-slate-200 px-2 py-1" :aria-label="t('search.perPageAria')">
            <option :value="20">20</option>
            <option :value="30">30</option>
            <option :value="50">50</option>
            <option :value="100">100</option>
          </select>
          {{ t('hist.perPageUnit') }}
        </div>
        <div class="flex items-center gap-2">
          <button class="btn-secondary !px-2.5 !py-1.5" :disabled="page <= 1 || loading" :aria-label="t('common.previousPage')" @click="page -= 1"><ChevronLeft class="h-4 w-4" /></button>
          <span>{{ t('common.pageOf', { page, total: Math.max(1, Math.ceil(total / pageSize)) }) }}</span>
          <button class="btn-secondary !px-2.5 !py-1.5" :disabled="page >= Math.ceil(total / pageSize) || loading" :aria-label="t('common.nextPage')" @click="page += 1"><ChevronRight class="h-4 w-4" /></button>
        </div>
      </div>
    </div>

    <ConfirmDialog
      :open="Boolean(deleteTarget)"
      :title="t('hist.deleteOneTitle')"
      :description="deleteTarget ? t('search.deleteDesc', { title: deleteTarget.title }) : ''"
      :confirm-text="t('common.delete')"
      danger
      :loading="deleting"
      @cancel="deleteTarget = null"
      @confirm="confirmDelete"
    />
  </div>
</template>
