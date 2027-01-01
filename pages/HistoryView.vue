<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { Trash2, FilterX, ChevronLeft, ChevronRight, Calendar, Download, List, Layers, RefreshCw } from 'lucide-vue-next';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import type { HistoryRecord, TopicBundle } from '../types';
import { historyService } from '../services/historyService';
import { insightService } from '../services/insightService';
import { parseDateInputEnd, parseDateInputStart } from '../utils/date';
import { openOriginalUrl, pushToast, refreshData, refreshTick } from '../app/state';
import { t } from '../i18n';
import HistoryList from '../components/HistoryList.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import TopicCard from '../components/TopicCard.vue';
import TopicDetailModal from '../components/TopicDetailModal.vue';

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
const startDate = ref('');
const endDate = ref('');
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
const hasFilters = computed(() => Boolean(domainFilter.value || startDate.value || endDate.value));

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
      startTime: parseDateInputStart(startDate.value),
      endTime: parseDateInputEnd(endDate.value),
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
  startDate.value = '';
  endDate.value = '';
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
      startTime: parseDateInputStart(startDate.value),
      endTime: parseDateInputEnd(endDate.value),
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

watch([domainFilter, startDate, endDate, sortBy, pageSize], () => {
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
  <div class="space-y-5">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="page-title">{{ t('hist.title') }}</h1>
        <p class="muted mt-1">{{ t('hist.subtitle') }}</p>
      </div>
      <RouterLink to="/settings" class="btn-secondary">
        <Download class="h-4 w-4" />
        {{ t('hist.exportData') }}
      </RouterLink>
    </div>

    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-xs" role="tablist" :aria-label="t('hist.viewModeAria')">
        <button
          role="tab"
          :aria-selected="viewMode === 'timeline'"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition"
          :class="viewMode === 'timeline' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50'"
          @click="switchViewMode('timeline')"
        >
          <List class="h-4 w-4" />{{ t('hist.timelineTab') }}
        </button>
        <button
          role="tab"
          :aria-selected="viewMode === 'topic'"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition"
          :class="viewMode === 'topic' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50'"
          @click="switchViewMode('topic')"
        >
          <Layers class="h-4 w-4" />{{ t('hist.topicTab') }}
        </button>
      </div>
      <span class="text-xs text-slate-400">{{ t('hist.topicHint') }}</span>
    </div>

    <div v-if="viewMode === 'topic'" class="space-y-4">
      <div class="card flex flex-wrap items-end gap-3 p-4">
        <label class="flex min-w-56 flex-1 flex-col gap-1.5 text-xs font-medium text-slate-600">
          {{ t('hist.topicFilterLabel') }}
          <input v-model="topicKeyword" class="input" :placeholder="t('hist.topicFilterPlaceholder')" :aria-label="t('hist.topicFilterAria')" />
        </label>
        <button class="btn-secondary" :disabled="topicRebuilding" @click="rebuildTopics">
          <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': topicRebuilding }" />
          {{ topicRebuilding ? t('hist.analyzing') : t('hist.reanalyzeTopics') }}
        </button>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-blue-50/60 px-4 py-3 text-xs text-slate-600">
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
    <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
      <div class="card p-3.5">
        <div class="text-xs text-slate-500">{{ t('hist.statRecords') }}</div>
        <div class="mt-1 text-xl font-bold text-slate-900">{{ historyStats.totalRecords.toLocaleString() }}</div>
      </div>
      <div class="card p-3.5">
        <div class="text-xs text-slate-500">{{ t('hist.statVisits') }}</div>
        <div class="mt-1 text-xl font-bold text-slate-900">{{ historyStats.totalVisits.toLocaleString() }}</div>
      </div>
      <div class="card p-3.5">
        <div class="text-xs text-slate-500">{{ t('hist.statToday') }}</div>
        <div class="mt-1 text-xl font-bold text-slate-900">{{ historyStats.todayRecords.toLocaleString() }}</div>
      </div>
      <div class="card p-3.5">
        <div class="text-xs text-slate-500">{{ t('hist.statDomains') }}</div>
        <div class="mt-1 text-xl font-bold text-slate-900">{{ historyStats.domainCount.toLocaleString() }}</div>
      </div>
    </div>

    <div class="card p-4">
      <div class="flex flex-wrap items-end gap-3">
        <label class="flex min-w-40 flex-1 flex-col gap-1.5 text-xs font-medium text-slate-600">
          {{ t('hist.domainFilter') }}
          <select v-model="domainFilter" class="input">
            <option value="">{{ t('hist.allDomains', { n: domains.length }) }}</option>
            <option v-for="domain in domains" :key="domain" :value="domain">{{ domain }}</option>
          </select>
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
          <span class="flex items-center gap-1"><Calendar class="h-3.5 w-3.5" />{{ t('hist.startDate') }}</span>
          <input v-model="startDate" type="date" class="input" :max="endDate || undefined" />
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
          <span class="flex items-center gap-1"><Calendar class="h-3.5 w-3.5" />{{ t('hist.endDate') }}</span>
          <input v-model="endDate" type="date" class="input" :min="startDate || undefined" />
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
          {{ t('hist.sortLabel') }}
          <select v-model="sortBy" class="input">
            <option value="lastVisitTime">{{ t('hist.sortLastVisit') }}</option>
            <option value="visitCount">{{ t('hist.sortVisitCount') }}</option>
          </select>
        </label>
        <button class="btn-secondary" :disabled="!hasFilters" @click="resetFilters">
          <FilterX class="h-4 w-4" />
          {{ t('hist.reset') }}
        </button>
      </div>

      <div class="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3.5">
        <div class="flex flex-wrap items-center gap-3">
          <label class="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" class="h-4 w-4 rounded border-slate-300 accent-blue-600" :checked="allPageSelected" :disabled="records.length === 0" @change="toggleAllPage" />
            {{ t('hist.selectAllPage') }}
          </label>
          <span v-if="selectedIds.length > 0" class="text-xs text-blue-600">{{ t('hist.selectedCount', { n: selectedIds.length }) }}</span>
          <span v-else class="text-xs text-slate-400">{{ t('hist.totalMatching', { n: total }) }}</span>
        </div>
        <div class="flex items-center gap-2">
          <button
            class="btn-danger-ghost"
            :disabled="!hasFilters || total === 0"
            :title="hasFilters ? undefined : t('hist.deleteMatchingHint')"
            @click="deleteMatchingOpen = true"
          >
            <Trash2 class="h-4 w-4" />
            {{ t('hist.deleteMatching', { n: total }) }}
          </button>
          <button class="btn-danger-ghost" :disabled="selectedIds.length === 0" @click="confirmBatchOpen = true">
            <Trash2 class="h-4 w-4" />
            {{ t('hist.batchDelete') }}{{ selectedIds.length ? ` (${selectedIds.length})` : '' }}
          </button>
        </div>
      </div>
    </div>

    <div class="card overflow-hidden">
      <div v-if="error" class="bg-red-50 px-5 py-3 text-sm text-red-700">
        {{ t('hist.loadFailed', { msg: error }) }}
        <button class="ml-2 font-medium underline" @click="load">{{ t('common.retry') }}</button>
      </div>
      <HistoryList
        :records="records"
        selectable
        :selected-ids="selectedIds"
        :empty-text="loading ? t('hist.loadingRecords') : hasFilters ? t('hist.emptyFiltered') : t('hist.emptyAll')"
        @toggle="toggleOne"
        @toggle-group="toggleGroup"
        @delete="singleDeleteTarget = $event"
      />
      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-white px-5 py-3 text-sm text-slate-600">
        <div class="flex items-center gap-2 text-xs text-slate-500">
          {{ t('common.perPage') }}
          <select v-model.number="pageSize" class="rounded-lg border border-slate-200 bg-white px-2 py-1" :aria-label="t('common.perPage')">
            <option :value="20">20</option>
            <option :value="50">50</option>
            <option :value="100">100</option>
            <option :value="200">200</option>
          </select>
          {{ t('hist.perPageUnit') }}
        </div>
        <div class="flex items-center gap-2">
          <button class="btn-secondary !px-2.5 !py-1.5" :disabled="page <= 1 || loading" :aria-label="t('common.previousPage')" @click="page -= 1">
            <ChevronLeft class="h-4 w-4" />
          </button>
          <span class="min-w-20 text-center text-xs">{{ t('common.pageOf', { page, total: totalPages }) }}</span>
          <button class="btn-secondary !px-2.5 !py-1.5" :disabled="page >= totalPages || loading" :aria-label="t('common.nextPage')" @click="page += 1">
            <ChevronRight class="h-4 w-4" />
          </button>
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
