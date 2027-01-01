<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { X, ExternalLink, ThumbsUp, ThumbsDown, Trash2, Save, Search as SearchIcon, Clock } from 'lucide-vue-next';
import type { FeedbackValue, TopicBundle, TopicStatus } from '../types';
import { insightService } from '../services/insightService';
import { openOriginalUrl, pushToast } from '../app/state';
import { formatDuration, formatNumber } from '../utils/format';

const props = defineProps<{ bundle: TopicBundle | null }>();
const emit = defineEmits<{ close: []; changed: [] }>();

const titleInput = ref('');
const goalInput = ref('');
const statusInput = ref<TopicStatus>('active');
const saving = ref(false);
const confirmDelete = ref(false);
const feedbackMap = ref<Record<string, FeedbackValue>>({});

const normalPages = computed(() => props.bundle?.pages.filter((p) => !p.isSearchPage) ?? []);
const searchEvidence = computed(() => props.bundle?.pages.filter((p) => p.isSearchPage) ?? []);

watch(
  () => props.bundle?.topic.id,
  async (id) => {
    confirmDelete.value = false;
    if (!props.bundle || !id) return;
    titleInput.value = props.bundle.topic.title;
    goalInput.value = props.bundle.topic.goalNote;
    statusInput.value = props.bundle.topic.status;
    try {
      feedbackMap.value = await insightService.listUrlFeedback();
    } catch {
      feedbackMap.value = {};
    }
  },
  { immediate: true },
);

function formatDateTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

async function saveMeta() {
  if (!props.bundle?.topic.id || saving.value) return;
  saving.value = true;
  try {
    await insightService.updateTopicMeta(props.bundle.topic.id, {
      title: titleInput.value,
      goalNote: goalInput.value,
      status: statusInput.value,
    });
    pushToast('success', '主题信息已保存。');
    emit('changed');
  } catch (err) {
    pushToast('error', `保存失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    saving.value = false;
  }
}

async function vote(url: string, value: FeedbackValue) {
  const canonical = url;
  const next = feedbackMap.value[canonical] === value ? null : value;
  await insightService.setUrlFeedback(url, next);
  const updated = { ...feedbackMap.value };
  if (next === null) delete updated[canonical];
  else updated[canonical] = next;
  feedbackMap.value = updated;
  pushToast('info', next === 'up' ? '已标记高价值，后续同类推荐优先。' : next === 'down' ? '已减少推荐该网页。' : '已撤销反馈标记。');
  emit('changed');
}

async function removeGrouping() {
  if (!props.bundle?.topic.id) return;
  await insightService.deleteTopicGrouping(props.bundle.topic.id);
  pushToast('success', '已删除该主题分组，原始浏览历史保持不变（下次重新分析可能重新聚类）。');
  emit('changed');
  emit('close');
}
</script>

<template>
  <Teleport to="body">
    <div v-if="bundle" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true" @click.self="emit('close')">
      <div class="card flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden shadow-2xl">
        <div class="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4">
          <div>
            <h3 class="text-lg font-semibold text-slate-900">主题线索详情</h3>
            <p class="mt-0.5 text-xs text-slate-500">主题 ID #{{ bundle.topic.id }} · 派生分组数据，删除不影响原始历史</p>
          </div>
          <button class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="关闭主题详情" @click="emit('close')">
            <X class="h-5 w-5" />
          </button>
        </div>

        <div class="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          <section class="space-y-3">
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label class="sm:col-span-2 block text-xs font-medium text-slate-600">
                主题名称
                <input v-model="titleInput" class="input mt-1 w-full" maxlength="60" aria-label="主题名称" />
              </label>
              <label class="block text-xs font-medium text-slate-600">
                主题状态
                <select v-model="statusInput" class="input mt-1 w-full" aria-label="主题状态">
                  <option value="active">研究中</option>
                  <option value="paused">暂停关注</option>
                  <option value="archived">归档</option>
                </select>
              </label>
            </div>
            <label class="block text-xs font-medium text-slate-600">
              研究目标 / 备注（用于下次回来时快速找回上下文）
              <textarea v-model="goalInput" class="input mt-1 w-full" rows="2" maxlength="500" placeholder="例如：对比 Milvus 与 Qdrant 在内存受限环境下的索引召回率" />
            </label>
            <div class="flex justify-end">
              <button class="btn-secondary !py-1.5 !text-xs" :disabled="saving" @click="saveMeta">
                <Save class="h-3.5 w-3.5" /> {{ saving ? '保存中…' : '保存主题设置' }}
              </button>
            </div>
          </section>

          <section class="rounded-2xl bg-slate-50 p-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h4 class="text-sm font-semibold text-slate-800">主题线索概览</h4>
              <span class="text-xs text-slate-500">
                累计访问 {{ formatNumber(bundle.topic.pageCount) }} 次 · 去重网页 {{ bundle.topic.uniqueUrlCount }} 个 · 停留 {{ formatDuration(bundle.topic.totalDwellMs) }}
              </span>
            </div>
            <div class="mt-2.5 flex flex-wrap gap-1.5">
              <span v-for="kw in bundle.topic.keywords" :key="kw" class="rounded-md bg-white px-2 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-200">{{ kw }}</span>
            </div>
            <div v-if="bundle.topic.topQueries?.length" class="mt-3 space-y-1">
              <div class="text-xs font-medium text-slate-500">相关检索意图：</div>
              <div class="flex flex-wrap gap-1.5">
                <span v-for="q in bundle.topic.topQueries" :key="q.query" class="rounded-md bg-blue-50 px-2 py-1 text-xs text-blue-700">{{ q.query }}（{{ q.count }} 次）</span>
              </div>
            </div>
            <p class="mt-3 text-[11px] leading-relaxed text-slate-400">
              线索范围：{{ formatDateTime(bundle.topic.firstActiveAt) }} — {{ formatDateTime(bundle.topic.lastActiveAt) }}。以上内容由本地标题、域名、检索词和停留时长计算，未抓取网页正文。
            </p>
          </section>

          <section>
            <h4 class="text-sm font-semibold text-slate-800">去重后的高价值线索页面（{{ normalPages.length }}）</h4>
            <p class="mt-0.5 text-xs text-slate-400">已合并相同 URL 的不同跟踪参数版本，按价值分排序</p>
            <div class="mt-3 space-y-2">
              <div v-for="page in normalPages" :key="page.id ?? page.url" class="flex items-start justify-between gap-3 rounded-xl border border-slate-100 p-3 hover:border-slate-200">
                <div class="min-w-0 flex-1">
                  <button class="line-clamp-2 text-left text-sm font-medium text-slate-800 hover:text-blue-600" :title="page.url" @click="openOriginalUrl(page.url)">
                    {{ page.title }}
                  </button>
                  <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500" :title="page.valueReasons.join('；')">
                    <span class="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">价值 {{ page.valueScore }}</span>
                    <span class="inline-flex items-center gap-1"><Clock class="h-3 w-3" />{{ formatDuration(page.dwellMs) }}</span>
                    <span>访问 {{ page.visitCount }} 次</span>
                    <span>{{ page.domain }}</span>
                  </div>
                </div>
                <div class="flex shrink-0 items-center gap-0.5">
                  <button
                    class="rounded-lg p-1.5 transition"
                    :class="feedbackMap[page.url] === 'up' ? 'bg-emerald-50 text-emerald-600' : 'text-slate-400 hover:bg-slate-100'"
                    title="有用，优先推荐"
                    :aria-label="`有用 ${page.title}`"
                    @click="vote(page.url, 'up')"
                  >
                    <ThumbsUp class="h-3.5 w-3.5" />
                  </button>
                  <button
                    class="rounded-lg p-1.5 transition"
                    :class="feedbackMap[page.url] === 'down' ? 'bg-red-50 text-red-600' : 'text-slate-400 hover:bg-slate-100'"
                    title="减少推荐此页"
                    :aria-label="`减少推荐 ${page.title}`"
                    @click="vote(page.url, 'down')"
                  >
                    <ThumbsDown class="h-3.5 w-3.5" />
                  </button>
                  <button class="rounded-lg p-1.5 text-slate-400 hover:bg-blue-50 hover:text-blue-600" :aria-label="`打开 ${page.title}`" @click="openOriginalUrl(page.url)">
                    <ExternalLink class="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section v-if="searchEvidence.length">
            <h4 class="flex items-center gap-1.5 text-sm font-semibold text-slate-800"><SearchIcon class="h-4 w-4 text-slate-400" />关联检索页证据（{{ searchEvidence.length }}）</h4>
            <div class="mt-2 flex flex-wrap gap-2">
              <button v-for="sp in searchEvidence" :key="sp.id ?? sp.url" class="rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs text-slate-600 hover:bg-blue-50 hover:text-blue-700" @click="openOriginalUrl(sp.url)">
                {{ sp.title }}
              </button>
            </div>
          </section>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-white px-6 py-4">
          <div v-if="!confirmDelete">
            <button class="btn-danger-ghost !py-1.5 !text-xs" @click="confirmDelete = true">
              <Trash2 class="h-3.5 w-3.5" /> 删除此主题分组
            </button>
          </div>
          <div v-else class="flex items-center gap-2 text-xs text-red-600">
            <span>仅删除聚类分组，保留全部浏览记录？</span>
            <button class="btn-danger !px-2.5 !py-1 !text-xs" @click="removeGrouping">确认删除</button>
            <button class="btn-secondary !px-2.5 !py-1 !text-xs" @click="confirmDelete = false">取消</button>
          </div>
          <button class="btn-secondary" @click="emit('close')">关闭</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
