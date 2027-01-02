<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { X, ExternalLink, ThumbsUp, ThumbsDown, Trash2, Save, Search as SearchIcon, Clock, Bell } from 'lucide-vue-next';
import type { FeedbackValue, TopicBundle, TopicStatus } from '../types';
import { insightService } from '../services/insightService';
import { openOriginalUrl, pushToast } from '../app/state';
import { formatDuration, formatNumber } from '../utils/format';
import { trackPageInteractively } from '../utils/trackPage';
import { locale, t } from '../i18n';
import ShareUrlButton from './ShareUrlButton.vue';

const props = defineProps<{ bundle: TopicBundle | null }>();
const emit = defineEmits<{ close: []; changed: [] }>();

const titleInput = ref('');
const goalInput = ref('');
const saving = ref(false);
const confirmDelete = ref(false);
const feedbackMap = ref<Record<string, FeedbackValue>>({});
const statusSaving = ref<TopicStatus | null>(null);

const statusOptions: Array<{ value: TopicStatus; labelKey: 'topicModal.statusActive' | 'topicModal.statusPaused' | 'topicModal.statusArchived' }> = [
  { value: 'active', labelKey: 'topicModal.statusActive' },
  { value: 'paused', labelKey: 'topicModal.statusPaused' },
  { value: 'archived', labelKey: 'topicModal.statusArchived' },
];

const normalPages = computed(() => props.bundle?.pages.filter((p) => !p.isSearchPage) ?? []);
const searchEvidence = computed(() => props.bundle?.pages.filter((p) => p.isSearchPage) ?? []);

watch(
  () => props.bundle?.topic.id,
  async (id) => {
    confirmDelete.value = false;
    if (!props.bundle || !id) return;
    titleInput.value = props.bundle.topic.title;
    goalInput.value = props.bundle.topic.goalNote;
    try {
      feedbackMap.value = await insightService.listUrlFeedback();
    } catch {
      feedbackMap.value = {};
    }
  },
  { immediate: true },
);

function formatLocalDateTime(ts: number): string {
  return new Date(ts).toLocaleString(locale.value, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

async function saveMeta() {
  if (!props.bundle?.topic.id || saving.value) return;
  saving.value = true;
  try {
    await insightService.updateTopicMeta(props.bundle.topic.id, {
      title: titleInput.value,
      goalNote: goalInput.value,
    });
    pushToast('success', t('topicModal.saved'));
    emit('changed');
  } catch (err) {
    pushToast('error', t('topicModal.saveFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    saving.value = false;
  }
}

async function setStatus(status: TopicStatus) {
  if (!props.bundle?.topic.id || statusSaving.value) return;
  if (props.bundle.topic.status === status) return;
  statusSaving.value = status;
  try {
    await insightService.updateTopicMeta(props.bundle.topic.id, { status });
    pushToast('success', t('topicModal.statusSaved'));
    emit('changed');
  } catch (err) {
    pushToast('error', t('topicModal.saveFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    statusSaving.value = null;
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
  pushToast('info', next === 'up' ? t('topicModal.voteUp') : next === 'down' ? t('topicModal.voteDown') : t('topicModal.voteClear'));
  emit('changed');
}

async function removeGrouping() {
  if (!props.bundle?.topic.id) return;
  await insightService.deleteTopicGrouping(props.bundle.topic.id);
  pushToast('success', t('topicModal.groupDeleted'));
  emit('changed');
  emit('close');
}
</script>

<template>
  <Teleport to="body">
    <div v-if="bundle" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true" :aria-label="t('topicModal.title')" @click.self="emit('close')">
      <div class="card flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden shadow-2xl">
        <div class="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4">
          <div>
            <h3 class="text-lg font-semibold text-slate-900">{{ t('topicModal.title') }}</h3>
            <p class="mt-0.5 text-xs text-slate-500">{{ t('topicModal.subtitle', { id: bundle.topic.id ?? '' }) }}</p>
          </div>
          <button class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" :aria-label="t('topicModal.closeAria')" @click="emit('close')">
            <X class="h-5 w-5" />
          </button>
        </div>

        <div class="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          <section class="space-y-3">
            <label class="block text-xs font-medium text-slate-600">
              {{ t('topicModal.nameLabel') }}
              <input v-model="titleInput" class="input mt-1 w-full" maxlength="60" :aria-label="t('topicModal.nameLabel')" />
            </label>
            <label class="block text-xs font-medium text-slate-600">
              {{ t('topicModal.goalLabel') }}
              <textarea v-model="goalInput" class="input mt-1 w-full" rows="2" maxlength="500" :placeholder="t('topicModal.goalPlaceholder')" />
            </label>
            <div>
              <span class="text-xs font-medium text-slate-600">{{ t('topicModal.statusLabel') }}</span>
              <div class="mt-1.5 flex flex-wrap gap-1.5">
                <button
                  v-for="option in statusOptions"
                  :key="option.value"
                  class="rounded-full border px-3 py-1 text-xs transition-colors"
                  :class="bundle.topic.status === option.value ? 'border-[#3568D4] bg-[#F2F4F7] font-medium text-[#3568D4]' : 'border-slate-200 text-slate-600 hover:border-slate-300'"
                  :disabled="statusSaving !== null"
                  @click="setStatus(option.value)"
                >{{ t(option.labelKey) }}</button>
              </div>
            </div>
            <div class="flex justify-end">
              <button class="btn-secondary !py-1.5 !text-xs" :disabled="saving" @click="saveMeta">
                <Save class="h-3.5 w-3.5" /> {{ saving ? t('topicModal.saving') : t('topicModal.saveMeta') }}
              </button>
            </div>
          </section>

          <section class="rounded-2xl bg-slate-50 p-4">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h4 class="text-sm font-semibold text-slate-800">{{ t('topicModal.overview') }}</h4>
              <span class="text-xs text-slate-500">
                {{ t('topicModal.overviewStats', { visits: formatNumber(bundle.topic.pageCount), pages: bundle.topic.uniqueUrlCount, dwell: formatDuration(bundle.topic.totalDwellMs) }) }}
              </span>
            </div>
            <div class="mt-2.5 flex flex-wrap gap-1.5">
              <span v-for="kw in bundle.topic.keywords" :key="kw" class="rounded-md bg-white px-2 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-200">{{ kw }}</span>
            </div>
            <div v-if="bundle.topic.topQueries?.length" class="mt-3 space-y-1">
              <div class="text-xs font-medium text-slate-500">{{ t('topicModal.topQueries') }}</div>
              <div class="flex flex-wrap gap-1.5">
                <span v-for="q in bundle.topic.topQueries" :key="q.query" class="rounded-md bg-[#F2F4F7] px-2 py-1 text-xs text-blue-700">{{ t('topicModal.queryTimes', { q: q.query, n: q.count }) }}</span>
              </div>
            </div>
            <p class="mt-3 text-[11px] leading-relaxed text-slate-400">
              {{ t('topicModal.rangeNote', { start: formatLocalDateTime(bundle.topic.firstActiveAt), end: formatLocalDateTime(bundle.topic.lastActiveAt) }) }}
            </p>
          </section>

          <section>
            <h4 class="text-sm font-semibold text-slate-800">{{ t('topicModal.pagesTitle', { n: normalPages.length }) }}</h4>
            <p class="mt-0.5 text-xs text-slate-400">{{ t('topicModal.pagesSub') }}</p>
            <div class="mt-3 space-y-2">
              <div v-for="page in normalPages" :key="page.id ?? page.url" class="flex items-start justify-between gap-3 rounded-xl border border-slate-100 p-3 hover:border-slate-200">
                <div class="min-w-0 flex-1">
                  <button class="line-clamp-2 text-left text-sm font-medium text-slate-800 hover:text-blue-600" :title="page.url" @click="openOriginalUrl(page.url)">
                    {{ page.title }}
                  </button>
                  <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500" :title="page.valueReasons.join('；')">
                    <span class="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">{{ t('topicModal.valueScore', { score: page.valueScore }) }}</span>
                    <span class="inline-flex items-center gap-1"><Clock class="h-3 w-3" />{{ formatDuration(page.dwellMs) }}</span>
                    <span>{{ t('topicModal.visitTimes', { n: page.visitCount }) }}</span>
                    <span>{{ page.domain }}</span>
                  </div>
                </div>
                <div class="flex shrink-0 items-center gap-0.5">
                  <button
                    class="rounded-lg p-1.5 transition"
                    :class="feedbackMap[page.url] === 'up' ? 'bg-emerald-50 text-emerald-600' : 'text-slate-400 hover:bg-slate-100'"
                    :title="t('topicModal.useful')"
                    :aria-label="`${t('topicModal.useful')} ${page.title}`"
                    @click="vote(page.url, 'up')"
                  >
                    <ThumbsUp class="h-3.5 w-3.5" />
                  </button>
                  <button
                    class="rounded-lg p-1.5 transition"
                    :class="feedbackMap[page.url] === 'down' ? 'bg-[#F2F4F7] text-red-600' : 'text-slate-400 hover:bg-slate-100'"
                    :title="t('topicModal.lessRec')"
                    :aria-label="`${t('topicModal.lessRec')} ${page.title}`"
                    @click="vote(page.url, 'down')"
                  >
                    <ThumbsDown class="h-3.5 w-3.5" />
                  </button>
                  <button class="rounded-lg p-1.5 text-slate-400 hover:bg-amber-50 hover:text-amber-600" :title="t('topicModal.trackPage')" :aria-label="`${t('discover.track')} ${page.title}`" @click="trackPageInteractively(page.url, 60)">
                    <Bell class="h-3.5 w-3.5" />
                  </button>
                  <ShareUrlButton
                    :url="page.url"
                    :title="page.title"
                    :domain="page.domain"
                    variant="sm"
                    class="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                  />
                  <button class="rounded-lg p-1.5 text-slate-400 hover:bg-[#F2F4F7] hover:text-blue-600" :aria-label="`${t('historyList.openAria')} ${page.title}`" @click="openOriginalUrl(page.url)">
                    <ExternalLink class="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section v-if="searchEvidence.length">
            <h4 class="flex items-center gap-1.5 text-sm font-semibold text-slate-800"><SearchIcon class="h-4 w-4 text-slate-400" />{{ t('topicModal.evidenceTitle', { n: searchEvidence.length }) }}</h4>
            <div class="mt-2 flex flex-wrap gap-2">
              <div v-for="sp in searchEvidence" :key="sp.id ?? sp.url" class="inline-flex items-center gap-0.5 rounded-lg bg-slate-100 pr-1">
                <button class="px-2.5 py-1.5 text-xs text-slate-600 hover:text-blue-700" :title="sp.url" @click="openOriginalUrl(sp.url)">
                  {{ sp.title }}
                </button>
                <ShareUrlButton :url="sp.url" :title="sp.title" variant="xs" class="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700" />
              </div>
            </div>
          </section>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-white px-6 py-4">
          <div v-if="!confirmDelete">
            <button class="btn-danger-ghost !py-1.5 !text-xs" @click="confirmDelete = true">
              <Trash2 class="h-3.5 w-3.5" /> {{ t('topicModal.deleteGroup') }}
            </button>
          </div>
          <div v-else class="flex items-center gap-2 text-xs text-red-600">
            <span>{{ t('topicModal.confirmDeleteGroupQ') }}</span>
            <button class="btn-danger !px-2.5 !py-1 !text-xs" @click="removeGrouping">{{ t('topicModal.confirmDelete') }}</button>
            <button class="btn-secondary !px-2.5 !py-1 !text-xs" @click="confirmDelete = false">{{ t('common.cancel') }}</button>
          </div>
          <button class="btn-secondary" @click="emit('close')">{{ t('common.close') }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
