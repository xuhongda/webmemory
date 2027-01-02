<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight, RefreshCw, Search } from 'lucide-vue-next';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import type { HistoryRecord, TopicBundle } from '../types';
import { historyService } from '../services/historyService';
import { insightService } from '../services/insightService';
import { openOriginalUrl, pushToast, refreshData, refreshTick } from '../app/state';
import { t } from '../i18n';
import HistoryList from '../components/HistoryList.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import TopicCard from '../components/TopicCard.vue';
import TopicDetailModal from '../components/TopicDetailModal.vue';
import TopBar from '../components/TopBar.vue';
import { Button } from '../components/ui/button';

const route = useRoute();
const router = useRouter();
const viewMode = ref<'timeline' | 'topic'>(route.query.mode === 'topic' ? 'topic' : 'timeline');
const topicBundles = ref<TopicBundle[]>([]);
const topicLoading = ref(false);
const topicKeyword = ref('');
const topicRebuilding = ref(false);
const selectedTopicKey = ref<string | null>(null);
const historyStats = ref({ totalRecords: 0, totalVisits: 0, todayRecords: 0, domainCount: 0 });

const filteredTopicBundles = computed(() => {
  const kw = topicKeyword.value.trim().toLowerCase();
  return topicBundles.value.filter((bundle) => {
    if (!kw) return true;
    const haystack = `${bundle.topic.title} ${bundle.topic.keywords.join(' ')} ${bundle.pages.map((p) => p.title).join(' ')}`.toLowerCase();
    return haystack.includes(kw);
  });
});

const selectedTopicBundle = computed(() =>
  selectedTopicKey.value ? topicBundles.value.find((b) => b.topic.key === selectedTopicKey.value) ?? null : null,
);

const topicSummary = computed(() => {
  const uniquePages = new Set(topicBundles.value.flatMap((b) => b.pages.filter((p) => !p.isSearchPage).map((p) => p.canonicalUrl))).size;
  return { topicCount: topicBundles.value.length, uniquePages };
});

async function loadTopics() {
  topicLoading.value = true;
  try {
    topicBundles.value = await insightService.getTopicBundles();
  } catch (err) {
    pushToast('error', t('hist.loadTopicsFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    topicLoading.value = false;
  }
}

async function rebuildTopics() {
  topicRebuilding.value = true;
  try {
    await insightService.getDashboardData(true);
    await loadTopics();
    pushToast('success', t('hist.rebuildSuccess'));
  } catch (err) {
    pushToast('error', t('hist.rebuildFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    topicRebuilding.value = false;
  }
}

function switchViewMode(mode: 'timeline' | 'topic') {
  viewMode.value = mode;
  void router.replace({ query: mode === 'topic' ? { mode: 'topic' } : {} });
  if (mode === 'topic') void loadTopics();
}

watch(
  () => route.query.mode,
  (mode) => {
    const next = mode === 'topic' ? 'topic' : 'timeline';
    if (viewMode.value !== next) {
      viewMode.value = next;
      if (next === 'topic') void loadTopics();
    }
  },
);
watch(refreshTick, () => {
  if (viewMode.value === 'topic') void loadTopics();
});

const records = ref<HistoryRecord[]>([]);
const domains = ref<string[]>([]);
const selectedIds = ref<number[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(50);
const domainFilter = ref('');
const sortBy = ref<'lastVisitTime' | 'visitCount'>('lastVisitTime');
const loading = ref(true);
const error = ref('');
const deleting = ref(false);

const singleDeleteTarget = ref<HistoryRecord | null>(null);
const confirmBatchOpen = ref(false);
const deleteMatchingOpen = ref(false);
const deletingMatching = ref(false);
let requestId = 0;

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)));
const allPageSelected = computed(() => {
  const ids = records.value.map((item) => item.id).filter((id): id is number => id !== undefined);
  return ids.length > 0 && ids.every((id) => selectedIds.value.includes(id));
});
const hasActiveFilters = computed(() => Boolean(domainFilter.value));
const canResetFilters = computed(() => Boolean(domainFilter.value) || sortBy.value !== 'lastVisitTime');

async function loadDomains() {
  try {
    domains.value = await historyService.getDomains();
  } catch {
    // Domain filter options can be retried on next reload.
  }
}

async function load() {
  const current = ++requestId;
  loading.value = true;
  error.value = '';
  try {
    const [result, statsResult] = await Promise.all([
      historyService.list({
        offset: (page.value - 1) * pageSize.value,
        limit: pageSize.value,
        domain: domainFilter.value || undefined,
        sortBy: sortBy.value,
        sortDirection: 'desc',
      }),
      historyService.getStats(),
    ]);
    historyStats.value = statsResult;
    if (current !== requestId) return;
    if (result.items.length === 0 && result.total > 0 && page.value > 1) {
      page.value = totalPages.value;
      loading.value = false;
      return load();
    }
    records.value = result.items;
    total.value = result.total;
    const visibleIds = new Set(result.items.map((item) => item.id));
    selectedIds.value = selectedIds.value.filter((id) => visibleIds.has(id));
  } catch (err) {
    if (current === requestId) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (current === requestId) loading.value = false;
  }
}

function toggleOne(id: number) {
  selectedIds.value = selectedIds.value.includes(id)
    ? selectedIds.value.filter((item) => item !== id)
    : [...selectedIds.value, id];
}

function toggleGroup(ids: number[]) {
  const everySelected = ids.every((id) => selectedIds.value.includes(id));
  if (everySelected) selectedIds.value = selectedIds.value.filter((id) => !ids.includes(id));
  else selectedIds.value = Array.from(new Set([...selectedIds.value, ...ids]));
}

function toggleAllPage() {
  const ids = records.value.map((item) => item.id).filter((id): id is number => id !== undefined);
  if (allPageSelected.value) selectedIds.value = [];
  else selectedIds.value = ids;
}

function resetFilters() {
  domainFilter.value = '';
  sortBy.value = 'lastVisitTime';
  page.value = 1;
  void load();
}

async function confirmDeleteOne() {
  if (!singleDeleteTarget.value?.id) return;
  deleting.value = true;
  const id = singleDeleteTarget.value.id;
  try {
    // 先取出完整记录，删除后可用于撤销。
    const [snapshot] = await historyService.getByIds([id]);
    await historyService.deleteByIds([id]);
    singleDeleteTarget.value = null;
    pushToast('success', t('hist.deletedOne'), 8000, snapshot
      ? { label: t('common.undo'), run: async () => { await historyService.restoreRecords([snapshot]); refreshData(); } }
      : undefined);
    refreshData();
  } catch (err) {
    pushToast('error', t('hist.deleteFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    deleting.value = false;
  }
}

async function confirmDeleteBatch() {
  deleting.value = true;
  try {
    const snapshots = await historyService.getByIds(selectedIds.value);
    const count = await historyService.deleteByIds(selectedIds.value);
    selectedIds.value = [];
    confirmBatchOpen.value = false;
    pushToast('success', t('hist.deletedBatch', { n: count }), 9000, snapshots.length
      ? { label: t('common.undo'), run: async () => { await historyService.restoreRecords(snapshots); refreshData(); } }
      : undefined);
    refreshData();
  } catch (err) {
    pushToast('error', t('hist.batchDeleteFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    deleting.value = false;
  }
}

async function confirmDeleteMatching() {
  deletingMatching.value = true;
  try {
    const count = await historyService.deleteByQuery({
      domain: domainFilter.value || undefined,
    });
    deleteMatchingOpen.value = false;
    selectedIds.value = [];
    pushToast('success', t('hist.deletedMatching', { n: count }), 6500);
    refreshData();
  } catch (err) {
    pushToast('error', t('hist.deleteFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    deletingMatching.value = false;
  }
}

watch([domainFilter, sortBy, pageSize], () => {
  page.value = 1;
  void load();
});
watch(page, load);
watch(refreshTick, () => {
  void load();
  void loadDomains();
});

onMounted(() => {
  void load();
  void loadDomains();
  if (viewMode.value === 'topic') void loadTopics();
});
onUnmounted(() => {
  requestId += 1;
});
</script>

<template>
  <div class="history-shell space-y-7">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#1D1D1F]">{{ t('hist.title') }}</h1>
        <p class="mt-2 text-[13px] leading-[1.6] text-[#86868B]">{{ t('hist.subtitle') }}</p>
      </div>
      <div class="flex flex-wrap items-center justify-end gap-2.5">
        <Button as-child variant="secondary" size="sm">
          <RouterLink to="/settings">
            {{ t('hist.exportData') }}
          </RouterLink>
        </Button>
        <TopBar />
      </div>
    </div>

    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="inline-flex items-center gap-0.5 rounded-[10px] bg-black/[0.05] p-0.5" role="tablist" :aria-label="t('hist.viewModeAria')">
        <button
          v-for="mode in ([{ key: 'timeline', label: t('hist.timelineTab') }, { key: 'topic', label: t('hist.topicTab') }] as const)"
          :key="mode.key"
          role="tab"
          :aria-selected="viewMode === mode.key"
          class="h-7 rounded-[8px] px-3 text-[12.5px] transition-colors"
          :class="viewMode === mode.key
            ? 'bg-white font-medium text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
            : 'text-[#6E6E73] hover:text-[#1D1D1F]'"
          @click="switchViewMode(mode.key)"
        >
          {{ mode.label }}
        </button>
      </div>
      <span class="text-[11.5px] leading-[1.6] text-[#A1A1A6]">{{ t('hist.topicHint') }}</span>
    </div>

    <div v-if="viewMode === 'topic'" class="space-y-4">
      <div class="card history-topic-filters">
        <div class="history-field topic-search-field">
          <span class="sr-only">{{ t('hist.topicFilterLabel') }}</span>
          <Search class="topic-search-icon h-4 w-4" aria-hidden="true" />
          <input v-model="topicKeyword" class="input pill-input" :placeholder="t('hist.topicFilterPlaceholder')" :aria-label="t('hist.topicFilterAria')" data-action="topic-search" />
        </div>
        <button class="btn-subtle" :disabled="topicRebuilding" data-action="rebuild-topics" @click="rebuildTopics">
          <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': topicRebuilding }" />
          {{ topicRebuilding ? t('hist.analyzing') : t('hist.reanalyzeTopics') }}
        </button>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-black/[0.035] px-4 py-3 text-xs text-[#6E6E73]">
        <span>{{ t('hist.summaryTopics', { topics: topicSummary.topicCount, pages: topicSummary.uniquePages }) }}</span>
        <span>{{ t('hist.summaryHint') }}</span>
      </div>

      <div v-if="topicLoading && topicBundles.length === 0" class="card p-10 text-center text-sm text-slate-400">{{ t('hist.loadingTopics') }}</div>
      <div v-else-if="filteredTopicBundles.length" class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <TopicCard v-for="bundle in filteredTopicBundles" :key="bundle.topic.key" :bundle="bundle" @open="selectedTopicKey = bundle.topic.key" @open-url="openOriginalUrl" />
      </div>
      <div v-else class="card p-10 text-center text-sm text-slate-400">{{ t('hist.emptyTopics') }}</div>
    </div>

    <template v-else>
    <dl class="grid grid-cols-2 gap-y-5 rounded-[18px] bg-white px-6 py-5 sm:grid-cols-4" data-history-stats>
      <div class="min-w-0">
        <dt class="text-[11.5px] text-[#86868B]">{{ t('hist.statRecords') }}</dt>
        <dd class="mt-1 text-[21px] font-semibold tabular-nums leading-none tracking-[-0.02em] text-[#1D1D1F]">{{ historyStats.totalRecords.toLocaleString() }}</dd>
      </div>
      <div class="min-w-0">
        <dt class="text-[11.5px] text-[#86868B]">{{ t('hist.statVisits') }}</dt>
        <dd class="mt-1 text-[21px] font-semibold tabular-nums leading-none tracking-[-0.02em] text-[#1D1D1F]">{{ historyStats.totalVisits.toLocaleString() }}</dd>
      </div>
      <div class="min-w-0">
        <dt class="text-[11.5px] text-[#86868B]">{{ t('hist.statToday') }}</dt>
        <dd class="mt-1 text-[21px] font-semibold tabular-nums leading-none tracking-[-0.02em] text-[#1D1D1F]">{{ historyStats.todayRecords.toLocaleString() }}</dd>
      </div>
      <div class="min-w-0">
        <dt class="text-[11.5px] text-[#86868B]">{{ t('hist.statDomains') }}</dt>
        <dd class="mt-1 text-[21px] font-semibold tabular-nums leading-none tracking-[-0.02em] text-[#1D1D1F]">{{ historyStats.domainCount.toLocaleString() }}</dd>
      </div>
    </dl>

    <div class="rounded-[18px] bg-white px-4 py-3" data-history-filters>
      <div class="flex flex-wrap items-center gap-2">
        <div class="min-w-0">
          <span class="sr-only">{{ t('hist.domainFilter') }}</span>
          <select
            v-model="domainFilter"
            class="h-8 max-w-[240px] rounded-[9px] border-0 bg-black/[0.05] px-3 text-[12.5px] text-[#1D1D1F] outline-none transition-colors focus:bg-black/[0.08]"
            :aria-label="t('hist.domainFilter')"
            data-action="history-domain-filter"
          >
            <option value="">{{ t('hist.allDomains', { n: domains.length }) }}</option>
            <option v-for="domain in domains" :key="domain" :value="domain">{{ domain }}</option>
          </select>
        </div>
        <div class="min-w-0">
          <span class="sr-only">{{ t('hist.sortLabel') }}</span>
          <select
            v-model="sortBy"
            class="h-8 rounded-[9px] border-0 bg-black/[0.05] px-3 text-[12.5px] text-[#1D1D1F] outline-none transition-colors focus:bg-black/[0.08]"
            :aria-label="t('hist.sortLabel')"
            data-action="history-sort"
          >
            <option value="lastVisitTime">{{ t('hist.sortLastVisit') }}</option>
            <option value="visitCount">{{ t('hist.sortVisitCount') }}</option>
          </select>
        </div>
        <button
          class="ml-auto text-[12.5px] text-[#86868B] transition-colors hover:text-[#1D1D1F] disabled:opacity-40"
          :disabled="!canResetFilters"
          data-action="reset-history-filters"
          @click="resetFilters"
        >{{ t('hist.reset') }}</button>
      </div>

      <div class="mt-2.5 flex flex-wrap items-center gap-3 px-0.5 text-[12px] text-[#86868B]">
        <label class="flex cursor-pointer items-center gap-2">
          <input type="checkbox" class="h-3.5 w-3.5 rounded-[4px] border-black/15 accent-[#2E5FE0]" :checked="allPageSelected" :disabled="records.length === 0" @change="toggleAllPage" />
          <span>{{ t('hist.selectAllPage') }}</span>
        </label>
        <span v-if="selectedIds.length > 0" class="tabular-nums text-[#1D1D1F]">{{ t('hist.selectedCount', { n: selectedIds.length }) }}</span>
        <span v-else class="tabular-nums">{{ t('hist.totalMatching', { n: total }) }}</span>

        <div v-if="selectedIds.length > 0 || hasActiveFilters" class="ml-auto flex items-center gap-3">
          <button
            v-if="hasActiveFilters"
            class="text-[12px] text-[#D70015] transition-opacity hover:underline disabled:opacity-40"
            :disabled="total === 0"
            :title="t('hist.deleteMatchingHint')"
            data-action="delete-matching-history"
            @click="deleteMatchingOpen = true"
          >{{ t('hist.deleteMatching', { n: total }) }}</button>
          <button
            v-if="selectedIds.length > 0"
            class="text-[12px] text-[#D70015] transition-opacity hover:underline"
            data-action="delete-selected-history"
            @click="confirmBatchOpen = true"
          >{{ t('hist.batchDelete') }} ({{ selectedIds.length }})</button>
        </div>
      </div>
    </div>

    <div class="overflow-hidden rounded-[18px] bg-white">
      <div v-if="error" class="bg-[#FF3B30]/8 px-5 py-3 text-[12.5px] text-[#D70015]">
        {{ t('hist.loadFailed', { msg: error }) }}
        <button class="ml-2 font-medium underline" @click="load">{{ t('common.retry') }}</button>
      </div>
      <HistoryList
        :records="records"
        selectable
        :selected-ids="selectedIds"
        :empty-text="loading ? t('hist.loadingRecords') : hasActiveFilters ? t('hist.emptyFiltered') : t('hist.emptyAll')"
        @toggle="toggleOne"
        @toggle-group="toggleGroup"
        @delete="singleDeleteTarget = $event"
      />
      <div class="flex flex-wrap items-center justify-between gap-3 px-4 pb-3 pt-1 text-[11.5px] text-[#86868B]">
        <div class="flex items-center gap-1.5">
          <span>{{ t('common.perPage') }}</span>
          <select v-model.number="pageSize" class="h-7 rounded-[7px] border-0 bg-black/[0.05] px-2 text-[11.5px] text-[#1D1D1F] outline-none" :aria-label="t('common.perPage')">
            <option :value="20">20</option>
            <option :value="50">50</option>
            <option :value="100">100</option>
            <option :value="200">200</option>
          </select>
          <span>{{ t('hist.perPageUnit') }}</span>
        </div>
        <div class="flex items-center gap-1">
          <Button variant="ghost" size="icon" :disabled="page <= 1 || loading" :aria-label="t('common.previousPage')" @click="page -= 1">
            <ChevronLeft class="h-4 w-4" :stroke-width="1.7" />
          </Button>
          <span class="min-w-16 text-center tabular-nums">{{ t('common.pageOf', { page, total: totalPages }) }}</span>
          <Button variant="ghost" size="icon" :disabled="page >= totalPages || loading" :aria-label="t('common.nextPage')" @click="page += 1">
            <ChevronRight class="h-4 w-4" :stroke-width="1.7" />
          </Button>
        </div>
      </div>
    </div>
    </template>

    <TopicDetailModal
      :bundle="selectedTopicBundle"
      @close="selectedTopicKey = null"
      @changed="loadTopics"
    />

    <ConfirmDialog
      :open="Boolean(singleDeleteTarget)"
      :title="t('hist.deleteOneTitle')"
      :description="singleDeleteTarget ? t('hist.deleteOneDesc', { title: singleDeleteTarget.title }) : ''"
      :confirm-text="t('common.delete')"
      danger
      :loading="deleting"
      @cancel="singleDeleteTarget = null"
      @confirm="confirmDeleteOne"
    />
    <ConfirmDialog
      :open="deleteMatchingOpen"
      :title="t('hist.deleteMatchingTitle')"
      :description="t('hist.deleteMatchingDesc', { n: total })"
      :confirm-text="t('hist.deleteMatchingConfirm')"
      danger
      :loading="deletingMatching"
      @cancel="deleteMatchingOpen = false"
      @confirm="confirmDeleteMatching"
    />
    <ConfirmDialog
      :open="confirmBatchOpen"
      :title="t('hist.deleteBatchTitle')"
      :description="t('hist.deleteBatchDesc', { n: selectedIds.length })"
      :confirm-text="t('hist.batchDelete')"
      danger
      :loading="deleting"
      @cancel="confirmBatchOpen = false"
      @confirm="confirmDeleteBatch"
    />
  </div>
</template>
