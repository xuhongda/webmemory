<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { RouterLink } from 'vue-router';
import {
  ChevronDown,
  DatabaseBackup,
  Plus,
  Settings,
  Trash2,
  X,
} from 'lucide-vue-next';
import type { DiscoverPreferences, SearchEngineId, TopicBundle } from '../types';
import { discoveryService } from '../services/discoveryService';
import { insightService } from '../services/insightService';
import { requestCrawlPermissions } from '../services/permissionService';
import { pushToast } from '../app/state';
import { t } from '../i18n';

const emit = defineEmits<{ changed: [] }>();

const prefs = ref<DiscoverPreferences | null>(null);
const topics = ref<TopicBundle[]>([]);
const loading = ref(true);
const busyKey = ref<string | null>(null);
const showAdvanced = ref(false);
const customInput = ref('');
const clearingCache = ref(false);

interface InterestTopic {
  key: string;
  title: string;
  keywords: string[];
  blocked: boolean;
}

const interestTopics = computed<InterestTopic[]>(() => {
  const current = prefs.value;
  if (!current) return [];
  const map = new Map<string, InterestTopic>();
  for (const bundle of topics.value) {
    map.set(bundle.topic.key, {
      key: bundle.topic.key,
      title: bundle.topic.title,
      keywords: bundle.topic.keywords.slice(0, 4),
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

async function load() {
  loading.value = true;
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

async function toggleFlag(key: 'discoveryEnabled' | 'autoDiscoveryEnabled' | 'updateNotificationsEnabled') {
  const current = prefs.value;
  if (!current || busyKey.value) return;
  const next = !current[key];
  if (next && (key === 'discoveryEnabled' || key === 'autoDiscoveryEnabled')) {
    const granted = await requestCrawlPermissions();
    if (!granted) {
      pushToast('error', t('prefs.permNeeded'));
      return;
    }
  }
  const patch: Partial<Omit<DiscoverPreferences, 'hasPermission'>> = {};
  patch[key] = next;
  let message = '';
  if (key === 'discoveryEnabled') {
    message = next ? t('prefs.toastRecOn') : t('prefs.toastRecOff');
  } else if (key === 'autoDiscoveryEnabled') {
    message = next ? t('prefs.toastAutoOn') : t('prefs.toastAutoOff');
  } else {
    message = next ? t('prefs.toastNotifyOn') : t('prefs.toastNotifyOff');
  }
  await savePatch(patch, key, message);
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

async function changeFollowingInterval(event: Event) {
  const minutes = Number((event.target as HTMLSelectElement).value);
  if (!Number.isFinite(minutes)) return;
  await savePatch({ followingDefaultInterval: minutes }, 'interval', t('prefs.intervalUpdated'));
}

async function changeSearchEngine(event: Event) {
  const value = (event.target as HTMLSelectElement).value as SearchEngineId;
  const allowed: SearchEngineId[] = ['baidu', 'bing', 'duckduckgo'];
  const engine = allowed.includes(value) ? value : 'duckduckgo';
  await savePatch({ defaultSearchEngine: engine }, 'engine', t('prefs.engineUpdated'));
}

async function clearCache() {
  if (clearingCache.value) return;
  clearingCache.value = true;
  try {
    await discoveryService.clearRecommendationCache();
    pushToast('success', t('prefs.cacheCleared'));
    emit('changed');
  } catch (err) {
    pushToast('error', t('prefs.cacheClearFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    clearingCache.value = false;
  }
}

onMounted(load);
defineExpose({ reload: load });
</script>

<template>
  <section class="space-y-4" :aria-label="t('prefs.aria')">
    <p class="text-xs leading-relaxed text-slate-500">{{ t('prefs.intro') }}</p>

    <div v-if="loading && !prefs" class="card p-8 text-center text-xs text-slate-400">{{ t('prefs.loading') }}</div>

    <template v-else-if="prefs">
      <div class="card divide-y divide-[#E8EEF5] !p-0">
        <div class="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div class="flex min-w-0 flex-1 items-start gap-3">
            <div>
              <h2 class="text-sm font-semibold text-slate-900">{{ t('prefs.smartRec') }}</h2>
              <p class="mt-0.5 text-xs leading-relaxed text-slate-500">{{ t('prefs.smartRecDesc') }}</p>
            </div>
          </div>
          <button
            role="switch"
            :aria-label="t('prefs.smartRec')"
            :aria-checked="prefs.discoveryEnabled"
            class="relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition disabled:opacity-50"
            :class="prefs.discoveryEnabled ? 'bg-blue-600' : 'bg-slate-300'"
            :disabled="busyKey === 'discoveryEnabled'"
            data-setting="discoveryEnabled"
            @click="toggleFlag('discoveryEnabled')"
          >
            <span class="inline-block h-5 w-5 transform rounded-full bg-white shadow transition" :class="prefs.discoveryEnabled ? 'translate-x-6' : 'translate-x-1'" />
          </button>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div class="flex min-w-0 flex-1 items-start gap-3">
            <div>
              <h2 class="text-sm font-semibold text-slate-900">{{ t('prefs.autoDisc') }}</h2>
              <p class="mt-0.5 text-xs leading-relaxed text-slate-500">{{ t('prefs.autoDiscDesc') }}</p>
            </div>
          </div>
          <button
            role="switch"
            :aria-label="t('prefs.autoDisc')"
            :aria-checked="prefs.autoDiscoveryEnabled"
            class="relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition disabled:opacity-50"
            :class="prefs.autoDiscoveryEnabled ? 'bg-blue-600' : 'bg-slate-300'"
            :disabled="busyKey === 'autoDiscoveryEnabled'"
            data-setting="autoDiscoveryEnabled"
            @click="toggleFlag('autoDiscoveryEnabled')"
          >
            <span class="inline-block h-5 w-5 transform rounded-full bg-white shadow transition" :class="prefs.autoDiscoveryEnabled ? 'translate-x-6' : 'translate-x-1'" />
          </button>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div class="flex min-w-0 flex-1 items-start gap-3">
            <div>
              <h2 class="text-sm font-semibold text-slate-900">{{ t('prefs.notify') }}</h2>
              <p class="mt-0.5 text-xs leading-relaxed text-slate-500">{{ t('prefs.notifyDesc') }}</p>
            </div>
          </div>
          <button
            role="switch"
            :aria-label="t('prefs.notify')"
            :aria-checked="prefs.updateNotificationsEnabled"
            class="relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition disabled:opacity-50"
            :class="prefs.updateNotificationsEnabled ? 'bg-blue-600' : 'bg-slate-300'"
            :disabled="busyKey === 'updateNotificationsEnabled'"
            data-setting="updateNotificationsEnabled"
            @click="toggleFlag('updateNotificationsEnabled')"
          >
            <span class="inline-block h-5 w-5 transform rounded-full bg-white shadow transition" :class="prefs.updateNotificationsEnabled ? 'translate-x-6' : 'translate-x-1'" />
          </button>
        </div>
      </div>

      <div class="card space-y-4 p-5">
        <div>
          <h2 class="text-base font-semibold text-slate-900">{{ t('prefs.interestsTitle') }}</h2>
          <p class="mt-1 text-xs leading-relaxed text-slate-500">{{ t('prefs.interestsDesc') }}</p>
        </div>

        <div v-if="interestTopics.length" class="flex flex-wrap gap-2">
          <div
            v-for="topic in interestTopics"
            :key="topic.key"
            class="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs"
            :class="topic.blocked ? 'border-slate-200 bg-slate-50 text-slate-400' : 'border-slate-200 bg-white text-slate-700'"
            :data-interest-topic="topic.key"
          >
            <div class="min-w-0">
              <div class="font-medium" :class="topic.blocked ? 'line-through decoration-slate-300' : ''">{{ topic.title }}</div>
              <div v-if="topic.keywords.length" class="mt-0.5 text-[11px] text-slate-400">{{ topic.keywords.join(' · ') }}</div>
            </div>
            <button
              class="shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium transition"
              :class="topic.blocked ? 'bg-white text-blue-600 ring-1 ring-slate-200 hover:bg-blue-50' : 'bg-slate-100 text-slate-600 hover:bg-amber-50 hover:text-amber-700'"
              :disabled="busyKey === `topic-${topic.key}`"
              :aria-label="topic.blocked ? `${t('prefs.restoreRec')} ${topic.title}` : `${t('prefs.lessRec')} ${topic.title}`"
              data-action="toggle-topic-block"
              @click="toggleBlocked(topic)"
            >{{ topic.blocked ? t('prefs.restoreRec') : t('prefs.lessRec') }}</button>
          </div>
        </div>
        <div v-else class="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs leading-relaxed text-slate-400">
          {{ t('prefs.noInterests') }}
        </div>

        <div class="border-t border-slate-100 pt-4">
          <h3 class="text-xs font-semibold text-slate-700">{{ t('prefs.addInterestTitle') }}</h3>
          <form class="mt-2 flex flex-wrap items-center gap-2" @submit.prevent="addCustomInterest">
            <input
              v-model="customInput"
              class="input !py-1.5 flex-1 !min-w-[220px] text-xs"
              :placeholder="t('prefs.interestPlaceholder')"
              :aria-label="t('prefs.interestAria')"
              maxlength="40"
            />
            <button type="submit" class="btn-secondary !py-1.5 !text-xs" :disabled="busyKey === 'custom-interest'" data-action="add-custom-interest">
              <Plus class="h-3.5 w-3.5" />{{ t('prefs.add') }}
            </button>
          </form>
          <div v-if="prefs.customInterests.length" class="mt-2.5 flex flex-wrap gap-1.5">
            <span
              v-for="item in prefs.customInterests"
              :key="item"
              class="inline-flex items-center gap-1 rounded-full bg-blue-50 py-1 pl-2.5 pr-1.5 text-xs text-blue-700"
            >
              {{ item }}
              <button
                class="rounded-full p-0.5 text-blue-400 hover:bg-blue-100 hover:text-blue-700"
                :aria-label="t('prefs.removeInterestAria', { item })"
                @click="removeCustomInterest(item)"
              >
                <X class="h-3 w-3" />
              </button>
            </span>
          </div>
        </div>
      </div>

      <div class="card flex flex-wrap items-center justify-between gap-4 p-5">
        <div class="flex min-w-0 flex-1 items-start gap-3">
          <div>
            <h2 class="text-sm font-semibold text-slate-900">{{ t('prefs.privacyTitle') }}</h2>
            <p class="mt-0.5 text-xs leading-relaxed text-slate-500">{{ t('prefs.privacyDesc') }}</p>
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <RouterLink to="/settings" class="btn-secondary !py-1.5 !text-xs"><Settings class="h-3.5 w-3.5" />{{ t('prefs.privacySettings') }}</RouterLink>
          <RouterLink to="/settings" class="btn-secondary !py-1.5 !text-xs"><DatabaseBackup class="h-3.5 w-3.5" />{{ t('prefs.backupRestore') }}</RouterLink>
        </div>
      </div>

      <div class="card p-5">
        <button
          class="flex w-full items-center justify-between gap-3 text-left"
          :aria-expanded="showAdvanced"
          aria-controls="discover-advanced-settings"
          data-action="toggle-advanced-preferences"
          @click="showAdvanced = !showAdvanced"
        >
          <div>
            <h2 class="text-sm font-semibold text-slate-900">{{ t('prefs.advancedTitle') }}</h2>
            <p class="mt-0.5 text-xs text-slate-500">{{ t('prefs.advancedDesc') }}</p>
          </div>
          <ChevronDown class="h-4 w-4 shrink-0 text-slate-400 transition" :class="{ 'rotate-180': showAdvanced }" />
        </button>

        <div v-if="showAdvanced" id="discover-advanced-settings" class="mt-4 space-y-4 border-t border-slate-100 pt-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div class="text-sm font-medium text-slate-800">{{ t('prefs.defaultInterval') }}</div>
              <div class="mt-0.5 text-xs text-slate-500">{{ t('prefs.defaultIntervalDesc') }}</div>
            </div>
            <select
              :value="prefs.followingDefaultInterval"
              class="input !w-auto !py-1.5 text-xs"
              :aria-label="t('prefs.defaultInterval')"
              @change="changeFollowingInterval"
            >
              <option :value="15">{{ t('interval.everyMinutes', { n: 15 }) }}</option>
              <option :value="30">{{ t('interval.everyMinutes', { n: 30 }) }}</option>
              <option :value="60">{{ t('interval.everyHours', { n: 1 }) }}</option>
              <option :value="360">{{ t('interval.everyHours', { n: 6 }) }}</option>
              <option :value="1440">{{ t('interval.everyHours', { n: 24 }) }}</option>
              <option :value="10080">{{ t('interval.days', { n: 7 }) }}</option>
            </select>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-50 pt-4">
            <div>
              <div class="text-sm font-medium text-slate-800">{{ t('prefs.defaultEngine') }}</div>
              <div class="mt-0.5 text-xs text-slate-500">{{ t('prefs.defaultEngineDesc') }}</div>
            </div>
            <select
              :value="prefs.defaultSearchEngine"
              class="input !w-auto !py-1.5 text-xs"
              :aria-label="t('prefs.engineAria')"
              @change="changeSearchEngine"
            >
              <option value="baidu">百度（中文内容）</option>
              <option value="bing">必应（技术资料）</option>
              <option value="duckduckgo">DuckDuckGo（海外网络）</option>
            </select>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-50 pt-4">
            <div>
              <div class="text-sm font-medium text-slate-800">{{ t('prefs.clearCacheTitle') }}</div>
              <div class="mt-0.5 text-xs text-slate-500">{{ t('prefs.clearCacheDesc') }}</div>
            </div>
            <button class="btn-secondary !py-1.5 !text-xs" :disabled="clearingCache" data-action="clear-recommendation-cache" @click="clearCache">
              <Trash2 class="h-3.5 w-3.5" />{{ clearingCache ? t('prefs.clearing') : t('prefs.clearRecCache') }}
            </button>
          </div>
        </div>
      </div>
    </template>

    <div v-else class="card p-8 text-center text-xs text-slate-400">
      {{ t('prefs.loadFailedMsg') }}
      <button class="ml-1 text-blue-600 hover:underline" @click="load">{{ t('prefs.retry') }}</button>
    </div>
  </section>
</template>
