<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Plus, Trash2, ShieldCheck, HardDrive, X, RefreshCw } from 'lucide-vue-next';
import type { AppSettings, HistoryStats } from '../types';
import { DEFAULT_SETTINGS } from '../types';
import { DEXIE_LIBRARY_VERSION } from '../database/db';
import { settingsService } from '../services/settingsService';
import { historyService } from '../services/historyService';
import { importBrowserHistory } from '../services/browserImportService';
import { pushToast, refreshData, refreshTick } from '../app/state';
import { formatBytes, formatNumber } from '../utils/format';
import { t } from '../i18n';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import BackupView from './BackupView.vue';

const route = useRoute();
const backupAnchor = ref<HTMLElement | null>(null);
const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS });
const stats = ref<HistoryStats>({ totalRecords: 0, totalVisits: 0, todayRecords: 0, domainCount: 0, databaseSizeBytes: null });
const domainInput = ref('');
const busySetting = ref(false);
const importing = ref(false);
const importDays = ref(90);
const clearDialogOpen = ref(false);
const clearing = ref(false);
const storagePersisted = ref<boolean | null>(null);
const storageBusy = ref(false);
const info = historyService.getDatabaseInfo();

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

const busyAttention = ref(false);
async function toggleAttentionTracking() {
  busyAttention.value = true;
  try {
    settings.value = await settingsService.setAttentionTracking(!settings.value.attentionTrackingEnabled);
    pushToast('success', settings.value.attentionTrackingEnabled ? t('settings.attentionOnToast') : t('settings.attentionOffToast'));
  } catch (err) {
    pushToast('error', t('settings.updateFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    busyAttention.value = false;
  }
}

async function toggleRecording() {
  busySetting.value = true;
  try {
    settings.value = await settingsService.toggleRecording(!settings.value.recordingEnabled);
    pushToast('success', settings.value.recordingEnabled ? t('settings.recOnToast') : t('settings.recOffToast'));
  } catch (err) {
    pushToast('error', t('settings.updateFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    busySetting.value = false;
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
  try {
    const result = await importBrowserHistory(importDays.value === 0 ? null : importDays.value);
    pushToast('success', t('settings.importResult', { fetched: result.fetched, added: result.added, updated: result.updated, skipped: result.skippedExcluded }), 6500);
    refreshData();
  } catch (err) {
    pushToast('error', t('settings.importFailed', { msg: err instanceof Error ? err.message : String(err) }), 6500);
  } finally {
    importing.value = false;
  }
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
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div class="flex items-start gap-3">
          <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600"><ShieldCheck class="h-5 w-5" /></div>
          <div>
            <h2 class="text-base font-semibold text-slate-900">{{ t('settings.autoRecTitle') }}</h2>
            <p class="mt-1 text-sm text-slate-500">{{ t('settings.autoRecDesc') }}</p>
          </div>
        </div>
        <button
          role="switch"
          :aria-label="t('settings.autoRecAria')"
          :aria-checked="settings.recordingEnabled"
          class="relative inline-flex h-7 w-12 cursor-pointer items-center rounded-full transition"
          :class="settings.recordingEnabled ? 'bg-blue-600' : 'bg-slate-300'"
          :disabled="busySetting"
          @click="toggleRecording"
        >
          <span class="inline-block h-5 w-5 transform rounded-full bg-white shadow transition" :class="settings.recordingEnabled ? 'translate-x-6' : 'translate-x-1'" />
        </button>
      </div>

      <div class="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5">
        <div>
          <h3 class="text-sm font-semibold text-slate-900">{{ t('settings.attentionTitle') }}</h3>
          <p class="mt-1 text-xs leading-relaxed text-slate-500">
            {{ t('settings.attentionDesc') }}
          </p>
        </div>
        <button
          role="switch"
          :aria-label="t('settings.attentionAria')"
          :aria-checked="settings.attentionTrackingEnabled"
          class="relative inline-flex h-7 w-12 cursor-pointer items-center rounded-full transition"
          :class="settings.attentionTrackingEnabled ? 'bg-blue-600' : 'bg-slate-300'"
          :disabled="busyAttention"
          @click="toggleAttentionTracking"
        >
          <span class="inline-block h-5 w-5 transform rounded-full bg-white shadow transition" :class="settings.attentionTrackingEnabled ? 'translate-x-6' : 'translate-x-1'" />
        </button>
      </div>

      <div class="mt-6 border-t border-slate-100 pt-5">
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
          <select v-model.number="importDays" class="input !w-36" :disabled="importing" :aria-label="t('settings.importRangeAria')">
            <option :value="7">{{ t('settings.last7Days') }}</option>
            <option :value="30">{{ t('settings.last30Days') }}</option>
            <option :value="90">{{ t('settings.last90Days') }}</option>
            <option :value="365">{{ t('settings.lastYear') }}</option>
            <option :value="0">{{ t('settings.allAvailable') }}</option>
          </select>
          <button class="btn-secondary" :disabled="importing" @click="runBrowserImport"><RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': importing }" />{{ importing ? t('settings.importing') : t('settings.import') }}</button>
          <button class="btn-danger-ghost ml-2" @click="clearDialogOpen = true"><Trash2 class="h-4 w-4" />{{ t('settings.clearAll') }}</button>
        </div>
      </div>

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
      <dl class="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3 lg:grid-cols-6">
        <div><dt class="text-xs text-slate-400">{{ t('settings.dbName') }}</dt><dd class="mt-1 font-medium text-slate-700">{{ info.databaseName }}</dd></div>
        <div><dt class="text-xs text-slate-400">Schema</dt><dd class="mt-1 font-medium text-slate-700">v{{ info.schemaVersion }}</dd></div>
        <div><dt class="text-xs text-slate-400">Dexie.js</dt><dd class="mt-1 font-medium text-slate-700">v{{ DEXIE_LIBRARY_VERSION }}</dd></div>
        <div><dt class="text-xs text-slate-400">{{ t('settings.historyCount') }}</dt><dd class="mt-1 font-medium text-slate-700">{{ formatNumber(stats.totalRecords) }}</dd></div>
        <div><dt class="text-xs text-slate-400">{{ t('settings.dbTables') }}</dt><dd class="mt-1 font-medium text-slate-700">{{ info.tables.join(', ') }}</dd></div>
        <div><dt class="text-xs text-slate-400">{{ t('settings.localUsage') }}</dt><dd class="mt-1 font-medium text-slate-700">{{ formatBytes(stats.databaseSizeBytes) }}</dd></div>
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
