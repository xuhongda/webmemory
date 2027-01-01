<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { ChevronDown, DatabaseBackup, Settings, Trash2 } from 'lucide-vue-next';
import type { DiscoverPreferences, SearchEngineId } from '../types';
import { discoveryService } from '../services/discoveryService';
import { pushToast } from '../app/state';
import { t } from '../i18n';

const emit = defineEmits<{ changed: [] }>();

const prefs = ref<DiscoverPreferences | null>(null);
const loading = ref(true);
const busyKey = ref<string | null>(null);
const showAdvanced = ref(false);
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
