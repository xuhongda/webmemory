<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import {
  History,
  MousePointerClick,
  CalendarDays,
  Layers,
  Database,
  Download,
  ArrowRight,
  ShieldCheck,
  X,
  RefreshCw,
  Sparkles,
  BrainCircuit,
  RotateCcw,
} from 'lucide-vue-next';
import type { AppSettings, DashboardInsightData, HistoryRecord, HistoryStats, InsightCard, TopicBundle } from '../types';
import { DEFAULT_SETTINGS } from '../types';
import { historyService } from '../services/historyService';
import { insightService } from '../services/insightService';
import { settingsService } from '../services/settingsService';
import { importBrowserHistory } from '../services/browserImportService';
import { openOriginalUrl, pushToast, refreshData, refreshTick } from '../app/state';
import { formatBytes, formatNumber } from '../utils/format';
import HistoryList from '../components/HistoryList.vue';
import InsightCardView from '../components/InsightCard.vue';
import TopicCard from '../components/TopicCard.vue';
import TopicDetailModal from '../components/TopicDetailModal.vue';

const router = useRouter();
const stats = ref<HistoryStats>({ totalRecords: 0, totalVisits: 0, todayRecords: 0, domainCount: 0, databaseSizeBytes: null });
const recent = ref<HistoryRecord[]>([]);
const topDomains = ref<Array<{ domain: string; count: number }>>([]);
const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS });
const insightData = ref<DashboardInsightData | null>(null);
const dismissedCount = ref(0);
const selectedTopicKey = ref<string | null>(null);
const loading = ref(true);
const rebuilding = ref(false);
const error = ref('');
let requestId = 0;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;

const showImportModal = ref(false);
const importDays = ref<number>(90);
const importing = ref(false);

const selectedBundle = computed<TopicBundle | null>(() => {
  if (!selectedTopicKey.value || !insightData.value) return null;
  return insightData.value.topics.find((b) => b.topic.key === selectedTopicKey.value) ?? null;
});

const visibleTopics = computed(() => insightData.value?.topics.filter((b) => b.topic.status !== 'archived').slice(0, 6) ?? []);
const reductionPercent = computed(() => {
  const ratio = insightData.value?.metrics.reductionRatio ?? 0;
  return Math.max(0, Math.round(ratio * 100));
});

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

async function load(forceRebuild = false) {
  const current = ++requestId;
  if (!insightData.value) loading.value = true;
  if (forceRebuild) rebuilding.value = true;
  error.value = '';
  try {
    const [insights, nextStats, recentResult, domains, nextSettings, dismissed] = await Promise.all([
      insightService.getDashboardData(forceRebuild),
      historyService.getStats(),
      historyService.list({ limit: 5 }),
      historyService.getDomainSummary(6),
      settingsService.getSettings(),
      insightService.getDismissedCount(),
    ]);
    if (current !== requestId) return;
    insightData.value = insights;
    stats.value = nextStats;
    recent.value = recentResult.items;
    topDomains.value = domains;
    settings.value = nextSettings;
    dismissedCount.value = dismissed;
  } catch (err) {
    if (current === requestId) error.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (current === requestId) {
      loading.value = false;
      rebuilding.value = false;
    }
  }
}

async function runManualRebuild() {
  await load(true);
  if (!error.value) pushToast('success', `重新分析完成：已更新 ${insightData.value?.topics.length ?? 0} 个主题与推荐线索。`);
}

async function restoreDismissed() {
  await insightService.restoreDismissedTopics();
  dismissedCount.value = 0;
  await load(false);
  pushToast('success', '已恢复全部已屏蔽主题的推荐。');
}

function handleCardAction(card: InsightCard) {
  if (card.type === 'noise') {
    void router.push({ path: '/history', query: { mode: 'topic' } });
    return;
  }
  if (card.urls[0]) openOriginalUrl(card.urls[0].url);
}

async function runImport() {
  importing.value = true;
  try {
    const result = await importBrowserHistory(importDays.value === 0 ? null : importDays.value);
    pushToast('success', `导入完成：读取 ${result.fetched} 条，新增 ${result.added} 条，合并更新 ${result.updated} 条，排除 ${result.skippedExcluded} 条。`, 6000);
    showImportModal.value = false;
    refreshData();
    await load(true);
  } catch (err) {
    pushToast('error', `导入浏览器历史失败：${err instanceof Error ? err.message : String(err)}`, 6500);
  } finally {
    importing.value = false;
  }
}

onMounted(() => void load(false));
watch(refreshTick, () => {
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => void load(false), 450);
});
onUnmounted(() => {
  requestId += 1;
  if (refreshTimer) clearTimeout(refreshTimer);
});
</script>

<template>
  <div class="space-y-6">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="page-title">今日记忆简报</h1>
        <p class="muted mt-1">浏览数据概览与本地主题洞察：从重合流水账中提炼你正在研究的问题。</p>
      </div>
      <div class="flex flex-wrap gap-2.5">
        <button class="btn-secondary" :disabled="rebuilding || loading" data-action="rebuild-insights" @click="runManualRebuild">
          <RefreshCw class="h-4 w-4" :class="{ 'animate-spin': rebuilding }" />
          {{ rebuilding ? '正在分析…' : '重新分析' }}
        </button>
        <button class="btn-secondary" @click="showImportModal = true">
          <Download class="h-4 w-4" />
          导入浏览器历史
        </button>
        <RouterLink to="/backup" class="btn-primary">
          <Database class="h-4 w-4" />
          备份数据
        </RouterLink>
      </div>
    </div>

    <div v-if="!settings.recordingEnabled" class="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
      <span>自动记录当前已暂停，新访问的网页不会写入 WebMemory（已保存的数据不受影响）。</span>
      <RouterLink to="/settings" class="font-medium underline">前往开启</RouterLink>
    </div>

    <div v-if="error" class="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
      {{ error }}
      <button class="ml-3 font-medium underline" @click="load(true)">重试</button>
    </div>

    <!-- 线索复盘 -->
    <section class="card overflow-hidden border-blue-100 bg-gradient-to-br from-white via-blue-50/30 to-indigo-50/30 p-6" aria-label="今日线索复盘">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2.5">
          <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm shadow-blue-200">
            <BrainCircuit class="h-5 w-5" />
          </div>
          <div>
            <h2 class="text-lg font-semibold text-slate-900">今日线索复盘</h2>
            <p class="text-xs text-slate-500">近 180 天窗口 · 标题 / 检索意图 / 前台停留时长联合分析 · 不读取网页正文</p>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <span class="rounded-lg bg-white/90 px-2.5 py-1 font-medium text-emerald-700 ring-1 ring-emerald-100">重合压缩 {{ reductionPercent }}%</span>
          <span v-if="insightData" class="rounded-lg bg-white/90 px-2.5 py-1 text-slate-500 ring-1 ring-slate-200">更新于 {{ formatTime(insightData.lastComputedAt) }}</span>
        </div>
      </div>

      <div v-if="loading && !insightData" class="mt-5 space-y-2.5">
        <div class="h-4 w-3/4 animate-pulse rounded bg-blue-100/60" />
        <div class="h-4 w-2/3 animate-pulse rounded bg-blue-100/60" />
        <div class="h-4 w-1/2 animate-pulse rounded bg-blue-100/60" />
      </div>
      <p v-else-if="insightData" class="mt-4 whitespace-pre-line text-sm leading-7 text-slate-700">{{ insightData.digest.summary }}</p>

      <div v-if="insightData && insightData.metrics.topKeywords.length" class="mt-4 flex flex-wrap items-center gap-1.5 border-t border-blue-100/60 pt-4">
        <span class="mr-1 text-xs font-medium text-slate-500">高频主题词：</span>
        <span v-for="kw in insightData.metrics.topKeywords.slice(0, 8)" :key="kw" class="rounded-lg bg-white/90 px-2 py-1 text-xs text-slate-600 ring-1 ring-slate-200/80">{{ kw }}</span>
      </div>
    </section>

    <!-- 推荐卡片 -->
    <section aria-label="智能推荐">
      <div class="mb-3 flex items-center justify-between">
        <div class="flex items-center gap-2">
          <Sparkles class="h-4.5 w-4.5 text-blue-600" />
          <h2 class="text-base font-semibold text-slate-900">个性化线索推荐</h2>
          <span class="text-xs text-slate-400">每张卡片均给出可解释依据，支持反馈</span>
        </div>
      </div>

      <div v-if="insightData && insightData.cards.length" class="grid grid-cols-1 gap-4 md:grid-cols-2">
        <InsightCardView v-for="card in insightData.cards" :key="card.id" :card="card" @action="handleCardAction" @changed="load(false)" />
      </div>
      <div v-else class="card p-6 text-center text-sm text-slate-500">
        <p>{{ loading ? '正在分析本地历史…' : '数据量较少时暂无法形成推荐。浏览一些网页或点击上方「导入浏览器历史」，即可生成继续研究、未解决检索与遗忘拾遗建议。' }}</p>
      </div>
    </section>

    <!-- 主题卡片 -->
    <section aria-label="研究主题">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Layers class="h-4.5 w-4.5 text-blue-600" />
          <h2 class="text-base font-semibold text-slate-900">正在研究的主题</h2>
          <span v-if="insightData" class="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{{ insightData.topics.filter((t) => t.topic.status !== 'archived').length }}</span>
        </div>
        <div class="flex items-center gap-3 text-sm">
          <button v-if="dismissedCount > 0" class="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-blue-600" @click="restoreDismissed">
            <RotateCcw class="h-3.5 w-3.5" />恢复 {{ dismissedCount }} 个已屏蔽主题推荐
          </button>
          <RouterLink to="/history?mode=topic" class="inline-flex items-center gap-1 font-medium text-blue-600 hover:text-blue-700">
            按主题查看全部 <ArrowRight class="h-4 w-4" />
          </RouterLink>
        </div>
      </div>

      <div v-if="visibleTopics.length" class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <TopicCard v-for="bundle in visibleTopics" :key="bundle.topic.key" :bundle="bundle" @open="selectedTopicKey = bundle.topic.key" @open-url="openOriginalUrl" />
      </div>
      <div v-else class="card p-6 text-center text-sm text-slate-400">暂无聚类主题，积累或导入浏览记录后将自动按研究问题归并。</div>
    </section>

    <!-- 基础统计概览（次要位置） -->
    <section aria-label="基础浏览统计" class="space-y-4 pt-2">
      <div class="flex items-center justify-between">
        <h2 class="text-sm font-semibold text-slate-600">基础统计</h2>
        <span class="text-xs text-slate-400">本地占用空间 {{ formatBytes(stats.databaseSizeBytes) }}</span>
      </div>
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div class="card p-4">
          <div class="flex items-center justify-between">
            <span class="text-sm font-medium text-slate-500">已记录网页</span>
            <History class="h-4 w-4 text-blue-500" />
          </div>
          <div class="mt-2 text-2xl font-semibold text-slate-900">{{ formatNumber(stats.totalRecords) }}</div>
        </div>
        <div class="card p-4">
          <div class="flex items-center justify-between">
            <span class="text-sm font-medium text-slate-500">累计访问次数</span>
            <MousePointerClick class="h-4 w-4 text-violet-500" />
          </div>
          <div class="mt-2 text-2xl font-semibold text-slate-900">{{ formatNumber(stats.totalVisits) }}</div>
        </div>
        <div class="card p-4">
          <div class="flex items-center justify-between">
            <span class="text-sm font-medium text-slate-500">今日活跃页面</span>
            <CalendarDays class="h-4 w-4 text-emerald-500" />
          </div>
          <div class="mt-2 text-2xl font-semibold text-slate-900">{{ formatNumber(stats.todayRecords) }}</div>
        </div>
        <div class="card p-4">
          <div class="flex items-center justify-between">
            <span class="text-sm font-medium text-slate-500">覆盖域名</span>
            <Layers class="h-4 w-4 text-amber-500" />
          </div>
          <div class="mt-2 text-2xl font-semibold text-slate-900">{{ formatNumber(stats.domainCount) }}</div>
        </div>
      </div>

      <div class="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div class="card overflow-hidden xl:col-span-2">
          <div class="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div>
              <h3 class="text-base font-semibold text-slate-900">最近流水记录</h3>
              <p class="text-xs text-slate-400">原始流水仅保留精简预览，主题视图可减少重合</p>
            </div>
            <RouterLink to="/history" class="inline-flex items-center gap-1 text-sm font-medium text-blue-600 hover:text-blue-700">
              查看全部 <ArrowRight class="h-4 w-4" />
            </RouterLink>
          </div>
          <HistoryList :records="recent" :deletable="false" :empty-text="loading ? '正在加载本地数据…' : '还没有记录。开启自动记录后浏览网页，或点击上方导入浏览器历史。'" />
        </div>

        <div class="space-y-5">
          <div class="card p-5">
            <h3 class="text-base font-semibold text-slate-900">高频域名</h3>
            <div v-if="topDomains.length === 0" class="py-6 text-center text-sm text-slate-400">暂无域名数据</div>
            <div v-else class="mt-3 space-y-2.5">
              <div v-for="item in topDomains" :key="item.domain" class="flex items-center justify-between gap-3">
                <span class="truncate rounded-lg bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700">{{ item.domain }}</span>
                <span class="text-sm font-semibold text-slate-600">{{ item.count }}</span>
              </div>
            </div>
          </div>

          <div class="card border-blue-100 bg-blue-50/40 p-5">
            <div class="flex items-center gap-2 text-sm font-semibold text-blue-900">
              <ShieldCheck class="h-4 w-4 text-blue-600" />
              分析边界与隐私说明
            </div>
            <p class="mt-2 text-xs leading-relaxed text-slate-600">
              主题与推荐完全在本机通过标题、域名、搜索词与前台停留时长计算，不调用外部模型、不上传任何数据，也不读取网页正文。历史记录来源仍受浏览器 History API 机制限制。
            </p>
          </div>
        </div>
      </div>
    </section>

    <TopicDetailModal :bundle="selectedBundle" @close="selectedTopicKey = null" @changed="load(false)" />

    <Teleport to="body">
      <div v-if="showImportModal" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4 backdrop-blur-[1px]" @click.self="!importing && (showImportModal = false)">
        <div class="card w-full max-w-md p-6 shadow-xl">
          <div class="flex items-start justify-between">
            <div>
              <h3 class="text-lg font-semibold text-slate-900">导入已有浏览器历史</h3>
              <p class="mt-1 text-sm text-slate-500">从浏览器 History API 读取历史记录并合并到本地数据库。</p>
            </div>
            <button class="rounded-lg p-1 text-slate-400 hover:bg-slate-100" :disabled="importing" aria-label="关闭" @click="showImportModal = false">
              <X class="h-5 w-5" />
            </button>
          </div>
          <label class="mt-5 block text-sm font-medium text-slate-700">导入时间范围</label>
          <select v-model.number="importDays" class="input mt-2 w-full" :disabled="importing">
            <option :value="7">最近 7 天</option>
            <option :value="30">最近 30 天</option>
            <option :value="90">最近 90 天（默认）</option>
            <option :value="180">最近 180 天</option>
            <option :value="365">最近 365 天</option>
            <option :value="0">浏览器保留的全部历史</option>
          </select>
          <p class="mt-3 text-xs leading-relaxed text-slate-500">
            相同 URL 会自动合并访问次数与时间，不会生成重复记录；设置中排除的域名不会被导入。浏览器可能只保留部分历史，具体范围以浏览器实现为准。
          </p>
          <div class="mt-6 flex justify-end gap-2.5">
            <button class="btn-secondary" :disabled="importing" @click="showImportModal = false">取消</button>
            <button class="btn-primary" :disabled="importing" @click="runImport">{{ importing ? '正在读取并合并…' : '开始导入' }}</button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
