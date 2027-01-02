<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { Compass, Trash2 } from 'lucide-vue-next';
import type { DiscoverPreferences, SearchEngineId } from '../types';
import { discoveryService } from '../services/discoveryService';
import { pushToast } from '../app/state';
import { t } from '../i18n';

const emit = defineEmits<{ changed: [] }>();

const prefs = ref<DiscoverPreferences | null>(null);
const loading = ref(true);
const busyKey = ref<string | null>(null);
const clearingCache = ref(false);

async function load() {
  loading.value = true;
  try {
    prefs.value = await discoveryService.getPreferences();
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

async function changeFollowingInterval(event: Event) {
  const minutes = Number((event.target as HTMLSelectElement).value);
  if (!Number.isFinite(minutes)) return;
  await savePatch({ followingDefaultInterval: minutes }, 'interval', t('prefs.intervalUpdated'));
}

async function changeSearchEngine(event: Event) {
  const value = (event.target as HTMLSelectElement).value as SearchEngineId;
  const engine: SearchEngineId = ['baidu', 'bing', 'duckduckgo'].includes(value) ? value : 'duckduckgo';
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
  <section class="settings-card" data-settings-section="discovery-preferences" :aria-label="t('prefs.aria')">
    <div class="settings-section-head">
      <span class="settings-icon" aria-hidden="true"><Compass class="h-4 w-4" /></span>
      <div class="settings-copy">
        <h2>{{ t('prefs.advancedTitle') }}</h2>
        <p>{{ t('prefs.advancedDesc') }}</p>
      </div>
    </div>

    <div class="settings-body">
      <div v-if="loading && !prefs" class="discovery-settings-state">{{ t('prefs.loading') }}</div>

      <template v-else-if="prefs">
        <div class="discovery-setting-row">
          <div class="discovery-setting-copy">
            <div>{{ t('prefs.defaultInterval') }}</div>
            <p>{{ t('prefs.defaultIntervalDesc') }}</p>
          </div>
          <select
            :value="prefs.followingDefaultInterval"
            class="input discovery-setting-control"
            :aria-label="t('prefs.defaultInterval')"
            data-action="set-following-interval"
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

        <div class="discovery-setting-row">
          <div class="discovery-setting-copy">
            <div>{{ t('prefs.defaultEngine') }}</div>
            <p>{{ t('prefs.defaultEngineDesc') }}</p>
          </div>
          <select
            :value="prefs.defaultSearchEngine"
            class="input discovery-setting-control"
            :aria-label="t('prefs.engineAria')"
            data-action="set-default-search-engine"
            @change="changeSearchEngine"
          >
            <option value="baidu">百度（中文内容）</option>
            <option value="bing">必应（技术资料）</option>
            <option value="duckduckgo">DuckDuckGo（海外网络）</option>
          </select>
        </div>

        <div class="discovery-setting-row discovery-setting-row-last">
          <div class="discovery-setting-copy">
            <div>{{ t('prefs.clearCacheTitle') }}</div>
            <p>{{ t('prefs.clearCacheDesc') }}</p>
          </div>
          <button
            class="btn-secondary btn-sm"
            :disabled="clearingCache"
            data-action="clear-recommendation-cache"
            @click="clearCache"
          >
            <Trash2 class="h-3.5 w-3.5" />
            {{ clearingCache ? t('prefs.clearing') : t('prefs.clearRecCache') }}
          </button>
        </div>
      </template>

      <div v-else class="discovery-settings-state">
        {{ t('prefs.loadFailedMsg') }}
        <button class="btn-soft btn-sm ml-2" @click="load">{{ t('prefs.retry') }}</button>
      </div>
    </div>
  </section>
</template>
