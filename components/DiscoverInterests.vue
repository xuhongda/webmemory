<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { ChevronDown, Compass, Minus, Plus, RotateCcw, X } from 'lucide-vue-next';
import type { DiscoverPreferences, TopicBundle } from '../types';
import { discoveryService } from '../services/discoveryService';
import { insightService } from '../services/insightService';
import { pushToast } from '../app/state';
import { t } from '../i18n';

const emit = defineEmits<{ changed: [] }>();

const prefs = ref<DiscoverPreferences | null>(null);
const topics = ref<TopicBundle[]>([]);
const loading = ref(true);
const busyKey = ref<string | null>(null);
const customInput = ref('');

interface InterestTopic {
  key: string;
  title: string;
  keywords: string[];
  blocked: boolean;
}

const MAX_TOPIC_CHIPS = 8;

const allInterestTopics = computed<InterestTopic[]>(() => {
  const current = prefs.value;
  if (!current) return [];
  // 主题包可能几百个（含「记录·美好」这类站点口号式碎片），优先展示页数多、热度高的真主题。
  const ranked = [...topics.value].sort(
    (a, b) =>
      b.topic.pageCount - a.topic.pageCount ||
      b.topic.heatScore - a.topic.heatScore ||
      b.topic.lastActiveAt - a.topic.lastActiveAt,
  );
  const solid = ranked.filter((bundle) => bundle.topic.pageCount >= 2);
  const map = new Map<string, InterestTopic>();
  for (const bundle of solid.length ? solid : ranked) {
    map.set(bundle.topic.key, {
      key: bundle.topic.key,
      title: bundle.topic.title,
      keywords: bundle.topic.keywords.slice(0, 3),
      blocked: current.blockedTopicKeys.includes(bundle.topic.key),
    });
  }
  for (const key of current.blockedTopicKeys) {
    if (!map.has(key)) {
      map.set(key, { key, title: t('prefs.reducedTopic'), keywords: [], blocked: true });
    }
  }
  return Array.from(map.values());
});

const interestTopics = computed(() => allInterestTopics.value.slice(0, MAX_TOPIC_CHIPS));
const activeInterestTopics = computed(() => interestTopics.value.filter((topic) => !topic.blocked));
const summaryItems = computed(() => [
  ...activeInterestTopics.value.map((topic) => topic.title),
  ...(prefs.value?.customInterests ?? []),
].slice(0, 4));
const summaryHasMore = computed(() => (
  activeInterestTopics.value.length + (prefs.value?.customInterests.length ?? 0) > summaryItems.value.length
));
const summaryText = computed(() => {
  if (loading.value && !prefs.value) return t('prefs.loading');
  if (!summaryItems.value.length) return t('prefs.interestsEmptySummary');
  const items = summaryItems.value.join('、');
  return summaryHasMore.value
    ? t('prefs.interestSummaryMore', { items })
    : items;
});
const isEmpty = computed(() => interestTopics.value.length === 0 && (prefs.value?.customInterests.length ?? 0) === 0);
const showEditor = ref(false);
const rootRef = ref<HTMLElement | null>(null);

async function load() {
  try {
    const [preferences, bundles] = await Promise.all([
      discoveryService.getPreferences(),
      insightService.getTopicBundles().catch(() => [] as TopicBundle[]),
    ]);
    prefs.value = preferences;
    topics.value = bundles;
  } catch (err) {
    pushToast('error', t('prefs.loadFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    loading.value = false;
  }
}

async function savePatch(
  patch: Partial<Omit<DiscoverPreferences, 'hasPermission'>>,
  key: string,
  successMessage?: string,
) {
  if (busyKey.value) return;
  busyKey.value = key;
  try {
    prefs.value = await discoveryService.updatePreferences(patch);
    emit('changed');
    if (successMessage) pushToast('success', successMessage);
  } catch (err) {
    pushToast('error', err instanceof Error ? err.message : String(err), 6000);
    await load();
  } finally {
    busyKey.value = null;
  }
}

async function toggleBlocked(topic: InterestTopic) {
  const current = prefs.value;
  if (!current || busyKey.value) return;
  const nextList = topic.blocked
    ? current.blockedTopicKeys.filter((key) => key !== topic.key)
    : [...current.blockedTopicKeys, topic.key];
  await savePatch(
    { blockedTopicKeys: nextList },
    `topic-${topic.key}`,
    topic.blocked ? t('prefs.toastRestored', { title: topic.title }) : t('prefs.toastReduced', { title: topic.title }),
  );
}

async function addCustomInterest() {
  const current = prefs.value;
  if (!current || busyKey.value) return;
  const value = customInput.value.trim().slice(0, 40);
  if (!value) return;
  if (current.customInterests.some((item) => item.toLowerCase() === value.toLowerCase())) {
    pushToast('info', t('prefs.interestExists'));
    customInput.value = '';
    return;
  }
  if (current.customInterests.length >= 20) {
    pushToast('info', t('prefs.interestLimit'));
    return;
  }
  await savePatch({ customInterests: [...current.customInterests, value] }, 'custom-interest', t('prefs.interestAdded', { value }));
  customInput.value = '';
}

async function removeCustomInterest(value: string) {
  const current = prefs.value;
  if (!current || busyKey.value) return;
  await savePatch(
    { customInterests: current.customInterests.filter((item) => item !== value) },
    `custom-${value}`,
    t('prefs.interestRemoved', { value }),
  );
}

function closeEditorOnOutsideClick(event: MouseEvent) {
  if (!showEditor.value || !rootRef.value) return;
  if (!rootRef.value.contains(event.target as Node)) showEditor.value = false;
}

function closeEditorOnEscape(event: KeyboardEvent) {
  if (event.key === 'Escape') showEditor.value = false;
}

onMounted(() => {
  void load();
  document.addEventListener('click', closeEditorOnOutsideClick);
  document.addEventListener('keydown', closeEditorOnEscape);
});

onBeforeUnmount(() => {
  document.removeEventListener('click', closeEditorOnOutsideClick);
  document.removeEventListener('keydown', closeEditorOnEscape);
});

defineExpose({ reload: load });
</script>

<template>
  <section
    ref="rootRef"
    class="interest-panel is-compact"
    :aria-label="t('prefs.interestsTitle')"
    data-discover-interests
  >
    <button
      type="button"
      class="interest-summary"
      :aria-expanded="showEditor"
      aria-controls="discover-interest-editor"
      :aria-label="showEditor ? t('prefs.interestsCollapse') : t('prefs.interestsExpand')"
      data-action="toggle-interest-editor"
      @click="showEditor = !showEditor"
    >
      <Compass class="interest-summary-icon" :stroke-width="1.8" />
      <span class="interest-summary-label">{{ t('prefs.interestsSummary') }}</span>
      <span class="interest-summary-text" :title="summaryText">{{ summaryText }}</span>
      <ChevronDown class="interest-chevron" :class="{ 'is-open': showEditor }" :stroke-width="2" />
    </button>

    <div v-if="showEditor" id="discover-interest-editor" class="interest-editor">
      <div class="interest-editor-head">
        <p class="interest-editor-note">{{ t('prefs.interestsNote') }}</p>
        <form class="interest-add-form" @submit.prevent="addCustomInterest">
          <input
            v-model="customInput"
            class="interest-input"
            :placeholder="t('prefs.interestPlaceholder')"
            :aria-label="t('prefs.interestAria')"
            maxlength="40"
          />
          <button type="submit" class="btn-secondary interest-add-button" :disabled="busyKey === 'custom-interest'" data-action="add-custom-interest">
            <Plus class="h-3.5 w-3.5" :stroke-width="2" />{{ t('prefs.add') }}
          </button>
        </form>
      </div>

      <div v-if="loading && !prefs" class="interest-skeleton" aria-hidden="true"></div>

      <div v-else-if="prefs" class="interest-chip-row">
        <template v-if="interestTopics.length">
          <span
            v-for="topic in interestTopics"
            :key="topic.key"
            class="interest-chip"
            :class="{ 'is-blocked': topic.blocked }"
            :data-interest-topic="topic.key"
            :title="topic.keywords.join(' · ')"
          >
            <span class="interest-chip-text">{{ topic.title }}</span>
            <button
              type="button"
              class="interest-chip-action"
              :disabled="busyKey === `topic-${topic.key}`"
              :aria-label="topic.blocked ? `${t('prefs.restoreRec')} ${topic.title}` : `${t('prefs.lessRec')} ${topic.title}`"
              :title="topic.blocked ? t('prefs.restoreRec') : t('prefs.lessRec')"
              data-action="toggle-topic-block"
              @click="toggleBlocked(topic)"
            >
              <RotateCcw v-if="topic.blocked" class="h-3 w-3" :stroke-width="2" />
              <Minus v-else class="h-3 w-3" :stroke-width="2" />
            </button>
          </span>
        </template>

        <span
          v-for="item in prefs.customInterests"
          :key="item"
          class="interest-chip is-custom"
          data-custom-interest
        >
          <span class="interest-chip-text">{{ item }}</span>
          <button
            type="button"
            class="interest-chip-action"
            :aria-label="t('prefs.removeInterestAria', { item })"
            :title="t('prefs.removeInterestAria', { item })"
            @click="removeCustomInterest(item)"
          >
            <X class="h-3 w-3" :stroke-width="2" />
          </button>
        </span>

        <span v-if="isEmpty" class="interest-empty">{{ t('prefs.noInterests') }}</span>
      </div>

      <p v-if="prefs" class="interest-auto-hint">{{ t('prefs.interestsAutoHint') }}</p>
    </div>
  </section>
</template>
