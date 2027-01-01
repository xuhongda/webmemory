<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { Trash2, FilterX, ChevronLeft, ChevronRight, Calendar, Download, List, Layers, RefreshCw } from 'lucide-vue-next';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import type { HistoryRecord, TopicBundle, TopicStatus } from '../types';
import { historyService } from '../services/historyService';
import { insightService } from '../services/insightService';
import { parseDateInputEnd, parseDateInputStart } from '../utils/date';
import { openOriginalUrl, pushToast, refreshData, refreshTick } from '../app/state';
import HistoryList from '../components/HistoryList.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import TopicCard from '../components/TopicCard.vue';
import TopicDetailModal from '../components/TopicDetailModal.vue';

const route = useRoute();
const router = useRouter();
const viewMode = ref<'timeline' | 'topic'>(route.query.mode === 'topic' ? 'topic' : 'timeline');
type TopicStatusFilter = 'all' | 'active-only' | TopicStatus;
const topicBundles = ref<TopicBundle[]>([]);
const topicLoading = ref(false);
const topicKeyword = ref('');
const topicStatusFilter = ref<TopicStatusFilter>('active-only');
const topicRebuilding = ref(false);
const selectedTopicKey = ref<string | null>(null);

const filteredTopicBundles = computed(() => {
  const kw = topicKeyword.value.trim().toLowerCase();
  return topicBundles.value.filter((bundle) => {
    if (topicStatusFilter.value === 'active-only' && bundle.topic.status !== 'active') return false;
    if (topicStatusFilter.value !== 'all' && topicStatusFilter.value !== 'active-only' && bundle.topic.status !== topicStatusFilter.value) return false;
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
    pushToast('error', `加载主题失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    topicLoading.value = false;
  }
}

async function rebuildTopics() {
  topicRebuilding.value = true;
  try {
    await insightService.getDashboardData(true);
    await loadTopics();
    pushToast('success', '主题聚合已重新计算。');
  } catch (err) {
    pushToast('error', `重新分析失败：${err instanceof Error ? err.message : String(err)}`);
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
    if (viewMode.value !== next) viewMode.value = next;
    if (next === 'topic') void loadTopics();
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
    const result = await historyService.list({
      offset: (page.value - 1) * pageSize.value,
      limit: pageSize.value,
      domain: domainFilter.value || undefined,
      startTime: parseDateInputStart(startDate.value),
      endTime: parseDateInputEnd(endDate.value),
      sortBy: sortBy.value,
      sortDirection: 'desc',
    });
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
  try {
    await historyService.deleteByIds([singleDeleteTarget.value.id]);
    pushToast('success', '已删除该条本地记录。');
    singleDeleteTarget.value = null;
    refreshData();
  } catch (err) {
    pushToast('error', `删除失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    deleting.value = false;
  }
}

async function confirmDeleteBatch() {
  deleting.value = true;
  try {
    const count = await historyService.deleteByIds(selectedIds.value);
    selectedIds.value = [];
    confirmBatchOpen.value = false;
    pushToast('success', `已删除 ${count} 条本地记录。`);
    refreshData();
  } catch (err) {
    pushToast('error', `批量删除失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    deleting.value = false;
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
});
onUnmounted(() => {
  requestId += 1;
});
</script>

<template>
  <div class="space-y-5">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="page-title">历史记录</h1>
        <p class="muted mt-1">按访问时间倒序管理本地记录。删除操作仅移除 WebMemory 中的数据，不影响浏览器原生历史。</p>
      </div>
      <RouterLink to="/backup" class="btn-secondary">
        <Download class="h-4 w-4" />
        导出数据
      </RouterLink>
    </div>

    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-xs" role="tablist" aria-label="历史视图模式">
        <button
          role="tab"
          :aria-selected="viewMode === 'timeline'"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition"
          :class="viewMode === 'timeline' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50'"
          @click="switchViewMode('timeline')"
        >
          <List class="h-4 w-4" />按时间流水
        </button>
        <button
          role="tab"
          :aria-selected="viewMode === 'topic'"
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-medium transition"
          :class="viewMode === 'topic' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-50'"
          @click="switchViewMode('topic')"
        >
          <Layers class="h-4 w-4" />按主题聚合
        </button>
      </div>
      <span class="text-xs text-slate-400">按主题聚合自动合并 UTM 跟踪参数与同源重复 URL，把搜索页归入意图证据</span>
    </div>

    <!-- 按主题聚合视图 -->
    <div v-if="viewMode === 'topic'" class="space-y-4">
      <div class="card flex flex-wrap items-end gap-3 p-4">
        <label class="flex min-w-56 flex-1 flex-col gap-1.5 text-xs font-medium text-slate-600">
          主题内关键词筛选
          <input v-model="topicKeyword" class="input" placeholder="搜索主题名、关键词或页面标题" aria-label="主题关键词筛选" />
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
          状态
          <select v-model="topicStatusFilter" class="input" aria-label="主题状态筛选">
            <option value="active-only">仅研究中</option>
            <option value="all">全部（含暂停/归档）</option>
            <option value="paused">暂停关注</option>
            <option value="archived">已归档</option>
          </select>
        </label>
        <button class="btn-secondary" :disabled="topicRebuilding" @click="rebuildTopics">
          <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': topicRebuilding }" />
          {{ topicRebuilding ? '分析中…' : '重新分析主题' }}
        </button>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-blue-50/60 px-4 py-3 text-xs text-slate-600">
        <span>共归并为 <strong class="text-blue-700">{{ topicSummary.topicCount }}</strong> 个主题，去重后 <strong class="text-blue-700">{{ topicSummary.uniquePages }}</strong> 个非搜索网页</span>
        <span>点击卡片可修改研究目标、查看高价值页面或归档主题（不影响原始历史记录）</span>
      </div>

      <div v-if="topicLoading" class="card p-10 text-center text-sm text-slate-400">正在整理主题分组…</div>
      <div v-else-if="filteredTopicBundles.length" class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <TopicCard v-for="bundle in filteredTopicBundles" :key="bundle.topic.key" :bundle="bundle" @open="selectedTopicKey = bundle.topic.key" @open-url="openOriginalUrl" />
      </div>
      <div v-else class="card p-10 text-center text-sm text-slate-400">没有符合筛选条件的主题，可调整筛选或点击「重新分析主题」。</div>
    </div>

    <template v-else>
    <div class="card p-4">
      <div class="flex flex-wrap items-end gap-3">
        <label class="flex min-w-40 flex-1 flex-col gap-1.5 text-xs font-medium text-slate-600">
          域名筛选
          <select v-model="domainFilter" class="input">
            <option value="">全部域名（{{ domains.length }}）</option>
            <option v-for="domain in domains" :key="domain" :value="domain">{{ domain }}</option>
          </select>
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
          <span class="flex items-center gap-1"><Calendar class="h-3.5 w-3.5" />开始日期</span>
          <input v-model="startDate" type="date" class="input" :max="endDate || undefined" />
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
          <span class="flex items-center gap-1"><Calendar class="h-3.5 w-3.5" />结束日期</span>
          <input v-model="endDate" type="date" class="input" :min="startDate || undefined" />
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
          排序
          <select v-model="sortBy" class="input">
            <option value="lastVisitTime">最近访问时间</option>
            <option value="visitCount">访问次数</option>
          </select>
        </label>
        <button class="btn-secondary" :disabled="!hasFilters" @click="resetFilters">
          <FilterX class="h-4 w-4" />
          重置
        </button>
      </div>

      <div class="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3.5">
        <div class="flex flex-wrap items-center gap-3">
          <label class="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" class="h-4 w-4 rounded border-slate-300 accent-blue-600" :checked="allPageSelected" :disabled="records.length === 0" @change="toggleAllPage" />
            全选本页
          </label>
          <span v-if="selectedIds.length > 0" class="text-xs text-blue-600">已选择 {{ selectedIds.length }} 条</span>
          <span v-else class="text-xs text-slate-400">共 {{ total }} 条符合条件的记录</span>
        </div>
        <div class="flex items-center gap-2">
          <button class="btn-danger-ghost" :disabled="selectedIds.length === 0" @click="confirmBatchOpen = true">
            <Trash2 class="h-4 w-4" />
            批量删除{{ selectedIds.length ? ` (${selectedIds.length})` : '' }}
          </button>
        </div>
      </div>
    </div>

    <div class="card overflow-hidden">
      <div v-if="error" class="bg-red-50 px-5 py-3 text-sm text-red-700">
        加载失败：{{ error }}
        <button class="ml-2 font-medium underline" @click="load">重试</button>
      </div>
      <HistoryList
        :records="records"
        selectable
        :selected-ids="selectedIds"
        :empty-text="loading ? '正在读取历史记录…' : hasFilters ? '没有符合筛选条件的记录。' : '暂无本地历史记录，浏览网页或导入浏览器历史后将在此显示。'"
        @toggle="toggleOne"
        @toggle-group="toggleGroup"
        @delete="singleDeleteTarget = $event"
      />
      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-white px-5 py-3 text-sm text-slate-600">
        <div class="flex items-center gap-2 text-xs text-slate-500">
          每页
          <select v-model.number="pageSize" class="rounded-lg border border-slate-200 bg-white px-2 py-1" aria-label="每页条数">
            <option :value="20">20</option>
            <option :value="50">50</option>
            <option :value="100">100</option>
            <option :value="200">200</option>
          </select>
          条
        </div>
        <div class="flex items-center gap-2">
          <button class="btn-secondary !px-2.5 !py-1.5" :disabled="page <= 1 || loading" aria-label="上一页" @click="page -= 1">
            <ChevronLeft class="h-4 w-4" />
          </button>
          <span class="min-w-20 text-center text-xs">第 {{ page }} / {{ totalPages }} 页</span>
          <button class="btn-secondary !px-2.5 !py-1.5" :disabled="page >= totalPages || loading" aria-label="下一页" @click="page += 1">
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
      title="删除这条本地记录？"
      :description="singleDeleteTarget ? `将从 WebMemory 数据库中删除「${singleDeleteTarget.title}」。再次访问该网页时，若自动记录开启会重新记录。` : ''"
      confirm-text="删除"
      danger
      :loading="deleting"
      @cancel="singleDeleteTarget = null"
      @confirm="confirmDeleteOne"
    />
    <ConfirmDialog
      :open="confirmBatchOpen"
      title="批量删除选中的记录？"
      :description="`确定从 WebMemory 本地数据库删除选中的 ${selectedIds.length} 条记录吗？此操作不可撤销，建议提前备份。`"
      confirm-text="批量删除"
      danger
      :loading="deleting"
      @cancel="confirmBatchOpen = false"
      @confirm="confirmDeleteBatch"
    />
  </div>
</template>
