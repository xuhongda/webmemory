<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Compass, Plus, X } from 'lucide-vue-next';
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
const hiddenTopicCount = computed(() => Math.max(0, allInterestTopics.value.length - interestTopics.value.length));
const isEmpty = computed(() => interestTopics.value.length === 0 && (prefs.value?.customInterests.length ?? 0) === 0);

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

onMounted(load);
defineExpose({ reload: load });
</script>

<template>
  <section
    class="rounded-[16px] bg-white px-4 py-3.5 ring-1 ring-slate-900/[0.04] shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
    :aria-label="t('prefs.interestsTitle')"
    data-discover-interests
  >
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0 flex-1">
        <h2 class="flex items-center gap-1.5 text-[13px] font-semibold text-[#202733]">
          <Compass class="h-3.5 w-3.5 shrink-0 text-[#3568D4]" :stroke-width="1.8" />
          {{ t('prefs.interestsTitle') }}
        </h2>
        <p class="mt-1 text-[12px] leading-[1.6] text-[#8A94A6]">{{ t('prefs.interestsNote') }}</p>
      </div>
      <form class="flex shrink-0 items-center gap-2" @submit.prevent="addCustomInterest">
        <input
          v-model="customInput"
          class="input !h-8 !min-h-8 !w-[188px] !py-1 text-[12px]"
          :placeholder="t('prefs.interestPlaceholder')"
          :aria-label="t('prefs.interestAria')"
          maxlength="40"
        />
        <button type="submit" class="btn-secondary !h-8 !px-2.5 !text-[12px]" :disabled="busyKey === 'custom-interest'" data-action="add-custom-interest">
          <Plus class="h-3.5 w-3.5" :stroke-width="1.9" />{{ t('prefs.add') }}
        </button>
      </form>
    </div>

    <div v-if="loading && !prefs" class="mt-2 h-6 animate-pulse rounded-full bg-[#F7F8FA]" aria-hidden="true"></div>

    <div v-else-if="prefs" class="mt-2.5 flex flex-wrap items-center gap-1.5">
      <template v-if="interestTopics.length">
        <span
          v-for="topic in interestTopics"
          :key="topic.key"
          class="inline-flex max-w-full items-center gap-1 rounded-full py-1 pl-2.5 pr-1 text-[12px]"
          :class="topic.blocked ? 'bg-[#F8FAFC] text-[#8A94A6]' : 'bg-[#F7F8FA] text-[#5B6573]'"
          :data-interest-topic="topic.key"
          :title="topic.keywords.join(' · ')"
        >
          <span class="max-w-[160px] truncate" :class="topic.blocked ? 'line-through decoration-slate-300' : ''">{{ topic.title }}</span>
          <button
            type="button"
            class="shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium transition-colors hover:bg-white"
            :class="topic.blocked ? 'text-[#3568D4]' : 'text-[#8A94A6] hover:text-[#202733]'"
            :disabled="busyKey === `topic-${topic.key}`"
            :aria-label="topic.blocked ? `${t('prefs.restoreRec')} ${topic.title}` : `${t('prefs.lessRec')} ${topic.title}`"
            data-action="toggle-topic-block"
            @click="toggleBlocked(topic)"
          >{{ topic.blocked ? t('prefs.restoreRec') : t('prefs.lessRec') }}</button>
        </span>
        <span v-if="hiddenTopicCount > 0" class="text-[11.5px] text-[#8A94A6]">{{ t('prefs.moreTopics', { n: hiddenTopicCount }) }}</span>
      </template>

      <span
        v-for="item in prefs.customInterests"
        :key="item"
        class="inline-flex max-w-full items-center gap-1 rounded-full bg-[#F2F4F7] py-1 pl-2.5 pr-1 text-[12px] text-[#2856B8]"
        data-custom-interest
      >
        <span class="max-w-[160px] truncate">{{ item }}</span>
        <button
          type="button"
          class="shrink-0 rounded-full p-0.5 text-[#6E8FC4] transition-colors hover:bg-white hover:text-[#2856B8]"
          :aria-label="t('prefs.removeInterestAria', { item })"
          @click="removeCustomInterest(item)"
        >
          <X class="h-3 w-3" :stroke-width="2" />
        </button>
      </span>

      <span v-if="isEmpty" class="text-[12px] text-[#8A94A6]">{{ t('prefs.noInterests') }}</span>
    </div>
  </section>
</template>
