<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Plus, Trash2, ShieldCheck, HardDrive, X, RefreshCw } from 'lucide-vue-next';
import type { AppSettings, HistoryStats } from '../types';
import { DEFAULT_SETTINGS } from '../types';
import { settingsService } from '../services/settingsService';
import { historyService } from '../services/historyService';
import { importBrowserHistory } from '../services/browserImportService';
import type { ImportProgress } from '../collectors/historyCollector';
import { isOperationCancelled } from '../utils/abort';
import { pushToast, refreshData, refreshTick } from '../app/state';
import { formatBytes, formatNumber } from '../utils/format';
import { t } from '../i18n';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import ProgressBar from '../components/ProgressBar.vue';
import BackupView from './BackupView.vue';

const route = useRoute();
const backupAnchor = ref<HTMLElement | null>(null);
const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS });
const stats = ref<HistoryStats>({ totalRecords: 0, totalVisits: 0, todayRecords: 0, domainCount: 0, databaseSizeBytes: null });
const domainInput = ref('');
const importing = ref(false);
const importRange = ref<'7' | '30' | '90' | '365' | 'all'>('90');
const importDays = computed<number | null>(() => (importRange.value === 'all' ? null : Number(importRange.value)));
const importProgress = ref<ImportProgress | null>(null);
let importController: AbortController | null = null;
const clearDialogOpen = ref(false);
const clearing = ref(false);
const storagePersisted = ref<boolean | null>(null);
const storageBusy = ref(false);

async function load() {
  try {
    const [nextSettings, nextStats] = await Promise.all([settingsService.getSettings(), historyService.getStats()]);
    settings.value = nextSettings;
    stats.value = nextStats;
    if (navigator.storage?.persisted) storagePersisted.value = await navigator.storage.persisted();
  } catch (err) {
    pushToast('error', t('settings.loadFailed', { msg: err instanceof Error ? err.message : String(err) }));
  }
}

async function addDomain() {
  if (!domainInput.value.trim()) return;
  try {
    settings.value = await settingsService.addExcludedDomain(domainInput.value);
    domainInput.value = '';
    pushToast('success', t('settings.excludeAdded'));
  } catch (err) {
    pushToast('error', err instanceof Error ? err.message : String(err));
  }
}

async function removeDomain(domain: string) {
  try {
    settings.value = await settingsService.removeExcludedDomain(domain);
    pushToast('success', t('settings.excludeRemoved', { domain }));
  } catch (err) {
    pushToast('error', t('settings.removeFailed', { msg: err instanceof Error ? err.message : String(err) }));
  }
}

async function runBrowserImport() {
  importing.value = true;
  importProgress.value = { phase: 'search', percent: 2, processed: 0, total: 0 };
  importController = new AbortController();
  try {
    const result = await importBrowserHistory(importDays.value, {
      signal: importController.signal,
      onProgress: (progress) => { importProgress.value = progress; },
    });
    pushToast('success', t('settings.importResult', { fetched: result.fetched, added: result.added, updated: result.updated, skipped: result.skippedExcluded }), 6500);
    refreshData();
  } catch (err) {
    if (isOperationCancelled(err)) {
      pushToast('info', t('dash.importCancelled'), 5000);
    } else {
      pushToast('error', t('settings.importFailed', { msg: err instanceof Error ? err.message : String(err) }), 6500);
    }
  } finally {
    importing.value = false;
    importProgress.value = null;
    importController = null;
  }
}

function cancelImport() {
  importController?.abort();
}

async function clearAll() {
  clearing.value = true;
  try {
    await historyService.clearAll();
    clearDialogOpen.value = false;
    pushToast('success', t('settings.clearSuccess'));
    refreshData();
  } catch (err) {
    pushToast('error', t('settings.clearFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    clearing.value = false;
  }
}

async function requestPersistence() {
  storageBusy.value = true;
  try {
    if (!navigator.storage?.persist) throw new Error(t('settings.persistUnsupported'));
    storagePersisted.value = await navigator.storage.persist();
    pushToast(
      storagePersisted.value ? 'success' : 'info',
      storagePersisted.value ? t('settings.persistGranted') : t('settings.persistDenied'),
    );
  } catch (err) {
    pushToast('error', t('settings.persistFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    storageBusy.value = false;
  }
}

function scrollToBackup() {
  backupAnchor.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

onMounted(() => {
  void load();
  if (route.query.section === 'import') window.setTimeout(scrollToBackup, 200);
});
watch(refreshTick, load);
</script>

<template>
  <div class="space-y-6">
    <div>
      <h1 class="page-title">{{ t('settings.title') }}</h1>
      <p class="muted mt-1">{{ t('settings.subtitle') }}</p>
    </div>

    <div class="card p-6">
      <div>
        <label class="block text-sm font-semibold text-slate-900">{{ t('settings.excludeTitle') }}</label>
        <p class="mt-1 text-xs text-slate-500">{{ t('settings.excludeDesc') }}</p>
        <form class="mt-3 flex flex-wrap gap-2" @submit.prevent="addDomain">
          <input v-model="domainInput" class="input min-w-56 flex-1" :placeholder="t('settings.domainPlaceholder')" :aria-label="t('settings.domainAria')" />
          <button type="submit" class="btn-primary"><Plus class="h-4 w-4" />{{ t('settings.addExclude') }}</button>
        </form>
        <div v-if="settings.excludedDomains.length > 0" class="mt-3 flex flex-wrap gap-2">
          <span v-for="domain in settings.excludedDomains" :key="domain" class="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-700">
            {{ domain }}
            <button class="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-red-600" :aria-label="t('settings.removeDomainAria', { domain })" @click="removeDomain(domain)">
              <X class="h-3.5 w-3.5" />
            </button>
          </span>
        </div>
        <p v-else class="mt-3 text-xs text-slate-400">{{ t('settings.noExcluded') }}</p>
      </div>
    </div>

    <div ref="backupAnchor" class="space-y-4">
      <div class="card flex flex-wrap items-center justify-between gap-4 p-5">
        <div class="min-w-[240px] flex-1">
          <h2 class="text-base font-semibold text-slate-900">{{ t('settings.importTitle') }}</h2>
          <p class="mt-1 text-xs leading-relaxed text-slate-500">{{ t('settings.importDesc') }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <select v-model="importRange" class="input w-auto" :disabled="importing" :aria-label="t('dash.importRangeLabel')">
            <option value="7">{{ t('dash.importRangeDays', { n: 7 }) }}</option>
            <option value="30">{{ t('dash.importRangeDays', { n: 30 }) }}</option>
            <option value="90">{{ t('dash.importRangeDays', { n: 90 }) }}</option>
            <option value="365">{{ t('dash.importRangeDays', { n: 365 }) }}</option>
            <option value="all">{{ t('dash.importRangeAll') }}</option>
          </select>
          <button class="btn-secondary" :disabled="importing" @click="runBrowserImport"><RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': importing }" />{{ importing ? t('settings.importing') : t('settings.import') }}</button>
          <button v-if="importing" class="btn-secondary" @click="cancelImport">{{ t('dash.cancelImport') }}</button>
          <button class="btn-danger-ghost ml-2" :disabled="importing" @click="clearDialogOpen = true"><Trash2 class="h-4 w-4" />{{ t('settings.clearAll') }}</button>
        </div>
      </div>
      <ProgressBar
        v-if="importProgress"
        class="mt-3"
        :percent="importProgress.percent"
        :message="importProgress.phase === 'search' ? t('dash.importPhaseSearch') : t('dash.importPhaseWrite', { done: importProgress.processed, total: importProgress.total })"
      />

      <BackupView embedded />
    </div>

    <div class="card p-6">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div class="flex items-center gap-2 text-base font-semibold text-slate-900">
          <HardDrive class="h-4.5 w-4.5 text-blue-600" />
          {{ t('settings.dbTitle') }}
        </div>
        <button class="btn-secondary" :disabled="storageBusy || storagePersisted === true" @click="requestPersistence">
          {{ storagePersisted ? t('settings.persistProtected') : storageBusy ? t('settings.persistRequesting') : t('settings.persistRequest') }}
        </button>
      </div>
      <dl class="mt-4 grid grid-cols-2 gap-4 text-sm">
        <div><dt class="text-xs text-slate-400">{{ t('settings.historyCount') }}</dt><dd class="mt-1 text-lg font-semibold text-slate-800">{{ formatNumber(stats.totalRecords) }}</dd></div>
        <div><dt class="text-xs text-slate-400">{{ t('settings.localUsage') }}</dt><dd class="mt-1 text-lg font-semibold text-slate-800">{{ formatBytes(stats.databaseSizeBytes) }}</dd></div>
      </dl>
      <p class="mt-4 flex items-center gap-1.5 text-xs text-slate-500">
        <ShieldCheck class="h-3.5 w-3.5 text-emerald-500" />
        {{ t('settings.privacyPromise') }}
      </p>
    </div>

    <ConfirmDialog
      :open="clearDialogOpen"
      :title="t('settings.clearDialogTitle')"
      :description="t('settings.clearDialogDesc', { n: stats.totalRecords })"
      :confirm-text="t('settings.confirmClearAll')"
      danger
      :loading="clearing"
      @cancel="clearDialogOpen = false"
      @confirm="clearAll"
    />
  </div>
</template>
