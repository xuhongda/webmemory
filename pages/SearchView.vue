<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Search, FilterX, ChevronLeft, ChevronRight, Sparkles, Clock } from 'lucide-vue-next';
import type { HistoryRecord } from '../types';
import { historyService } from '../services/historyService';
import { historySearchService } from '../search/searchService';
import { onDataChanged, GLOBAL_SEARCH_EVENT } from '../utils/events';
import { pushToast, refreshTick } from '../app/state';
import HistoryList from '../components/HistoryList.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';

const route = useRoute();
const router = useRouter();
const keyword = ref(String(route.query.q ?? ''));
const appliedKeyword = ref(keyword.value);
const domainFilter = ref('');
const startDate = ref('');
const endDate = ref('');
const sortBy = ref<'relevance' | 'lastVisitTime' | 'visitCount'>('relevance');
const domains = ref<string[]>([]);
const results = ref<HistoryRecord[]>([]);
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
    pushToast('error', `搜索索引更新失败：${err instanceof Error ? err.message : String(err)}`);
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
    await historyService.deleteByIds([deleteTarget.value.id]);
    deleteTarget.value = null;
    pushToast('success', '已删除该条本地记录。');
    await rebuildIndex();
    await runSearch();
  } catch (err) {
    pushToast('error', `删除失败：${err instanceof Error ? err.message : String(err)}`);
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
      <div>
        <h1 class="page-title">历史搜索</h1>
        <p class="muted mt-1">基于 MiniSearch 的纯本地全文索引，支持中英文、标题、URL 和域名搜索。</p>
      </div>
      <button class="btn-secondary" :disabled="indexing" title="重新索引当前全部本地记录" @click="rebuildIndex().then(runSearch)">
        <Sparkles class="h-4 w-4" :class="indexing ? 'animate-spin' : ''" />
        {{ indexing ? `正在更新索引 ${indexProgress}%` : `已索引 ${indexCount} 条` }}
      </button>
    </div>

    <div class="card space-y-4 p-5">
      <form class="flex gap-2.5" @submit.prevent="submitSearch()">
        <div class="relative flex-1">
          <Search class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input v-model="keyword" type="search" class="input w-full pl-10" placeholder="输入标题关键词、URL、域名，支持中文分词与英文前缀匹配" aria-label="搜索关键词" />
        </div>
        <button type="submit" class="btn-primary px-6">搜索</button>
      </form>

      <div class="flex flex-wrap items-end gap-3">
        <label class="flex min-w-44 flex-1 flex-col gap-1.5 text-xs font-medium text-slate-600">
          按域名筛选
          <select v-model="domainFilter" class="input">
            <option value="">全部域名</option>
            <option v-for="domain in domains" :key="domain" :value="domain">{{ domain }}</option>
          </select>
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
          起始日期
          <input v-model="startDate" type="date" class="input" :max="endDate || undefined" />
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
          截止日期
          <input v-model="endDate" type="date" class="input" :min="startDate || undefined" />
        </label>
        <label class="flex flex-col gap-1.5 text-xs font-medium text-slate-600">
          排序方式
          <select v-model="sortBy" class="input">
            <option value="relevance">相关度优先</option>
            <option value="lastVisitTime">最近访问优先</option>
            <option value="visitCount">访问次数优先</option>
          </select>
        </label>
        <button class="btn-secondary" @click="resetFilters"><FilterX class="h-4 w-4" />清空筛选</button>
      </div>
      <div v-if="indexing" class="h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div class="h-full rounded-full bg-blue-500 transition-all" :style="{ width: `${Math.max(8, indexProgress)}%` }" />
      </div>
    </div>

    <div class="card overflow-hidden">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3 text-xs text-slate-500">
        <span>共找到 <strong class="text-slate-700">{{ total }}</strong> 条结果</span>
        <span class="flex items-center gap-1"><Clock class="h-3.5 w-3.5" />本地检索耗时 {{ elapsedMs.toFixed(1) }} ms</span>
      </div>
      <div v-if="error" class="bg-red-50 px-5 py-3 text-sm text-red-700">{{ error }} <button class="ml-2 underline" @click="runSearch">重试</button></div>
      <HistoryList
        :records="results"
        :highlight-query="appliedKeyword"
        :empty-text="loading ? '正在检索本地索引…' : appliedKeyword ? `没有找到包含「${appliedKeyword}」的本地记录。` : '当前筛选条件下没有浏览记录。'"
        @delete="deleteTarget = $event"
      />
      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
        <div class="flex items-center gap-2">
          每页
          <select v-model.number="pageSize" class="rounded-lg border border-slate-200 px-2 py-1" aria-label="每页结果数">
            <option :value="20">20</option>
            <option :value="30">30</option>
            <option :value="50">50</option>
            <option :value="100">100</option>
          </select>
          条
        </div>
        <div class="flex items-center gap-2">
          <button class="btn-secondary !px-2.5 !py-1.5" :disabled="page <= 1 || loading" aria-label="上一页" @click="page -= 1"><ChevronLeft class="h-4 w-4" /></button>
          <span>第 {{ page }} / {{ Math.max(1, Math.ceil(total / pageSize)) }} 页</span>
          <button class="btn-secondary !px-2.5 !py-1.5" :disabled="page >= Math.ceil(total / pageSize) || loading" aria-label="下一页" @click="page += 1"><ChevronRight class="h-4 w-4" /></button>
        </div>
      </div>
    </div>

    <ConfirmDialog
      :open="Boolean(deleteTarget)"
      title="删除这条本地记录？"
      :description="deleteTarget ? `将从本地数据库和搜索索引中删除「${deleteTarget.title}」。` : ''"
      confirm-text="删除"
      danger
      :loading="deleting"
      @cancel="deleteTarget = null"
      @confirm="confirmDelete"
    />
  </div>
</template>
