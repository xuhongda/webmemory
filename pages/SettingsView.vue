<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Globe, Plus, Trash2, ShieldCheck, HardDrive, X, RefreshCw } from 'lucide-vue-next';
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
import SiteIcon from '../components/ui/SiteIcon.vue';
import DiscoverPreferences from '../components/DiscoverPreferences.vue';
import BackupView from './BackupView.vue';
import TopBar from '../components/TopBar.vue';

const route = useRoute();
const backupAnchor = ref<HTMLElement | null>(null);
const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS });
const stats = ref<HistoryStats>({ totalRecords: 0, totalVisits: 0, todayRecords: 0, domainCount: 0, databaseSizeBytes: null });
const domainInput = ref('');
const addingDomain = ref(false);
const importing = ref(false);
const importError = ref('');
const importProgress = ref<ImportProgress | null>(null);
let importController: AbortController | null = null;
let progressFrame = 0;
let pendingProgress: ImportProgress | null = null;
const clearDialogOpen = ref(false);
const clearing = ref(false);
const storagePersisted = ref<boolean | null>(null);
const storageBusy = ref(false);

function scheduleImportProgress(progress: ImportProgress) {
  pendingProgress = progress;
  if (progressFrame) return;
  progressFrame = requestAnimationFrame(() => {
    progressFrame = 0;
    if (pendingProgress) {
      importProgress.value = pendingProgress;
      pendingProgress = null;
    }
  });
}

function flushImportProgress() {
  if (progressFrame) cancelAnimationFrame(progressFrame);
  progressFrame = 0;
  if (pendingProgress) {
    importProgress.value = pendingProgress;
    pendingProgress = null;
  }
}

async function loadSettings(): Promise<boolean> {
  try {
    settings.value = await settingsService.getSettings();
    return true;
  } catch (err) {
    pushToast('error', t('settings.loadFailed', { msg: err instanceof Error ? err.message : String(err) }));
    return false;
  }
}

async function loadStats() {
  try {
    stats.value = await historyService.getStats();
  } catch (err) {
    pushToast('error', t('settings.loadFailed', { msg: err instanceof Error ? err.message : String(err) }));
  }
}

async function checkPersistence() {
  if (!navigator.storage?.persisted) return;
  try {
    storagePersisted.value = await navigator.storage.persisted();
  } catch {
    storagePersisted.value = null;
  }
}

async function addDomain() {
  const domain = domainInput.value.trim();
  if (!domain || addingDomain.value) return;
  addingDomain.value = true;
  try {
    settings.value = await settingsService.addExcludedDomain(domain);
    domainInput.value = '';
    pushToast('success', t('settings.excludeAdded'));
  } catch (err) {
    pushToast('error', err instanceof Error ? err.message : String(err));
  } finally {
    addingDomain.value = false;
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

async function runBrowserImport(options: { silent?: boolean } = {}) {
  if (importing.value) return;
  importing.value = true;
  importError.value = '';
  importProgress.value = { phase: 'search', percent: 2, processed: 0, total: 0 };
  importController = new AbortController();
  try {
    const result = await importBrowserHistory({
      signal: importController.signal,
      onProgress: scheduleImportProgress,
    });
    flushImportProgress();
    await loadSettings();
    refreshData();
    if (!options.silent) {
      pushToast('success', t('settings.importResult', { fetched: result.fetched, added: result.added, updated: result.updated, skipped: result.skippedExcluded }), 6500);
    }
  } catch (err) {
    if (isOperationCancelled(err)) {
      if (!options.silent) pushToast('info', t('dash.importCancelled'), 5000);
    } else {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[WebMemory] Browser history sync failed:', err);
      importError.value = t('settings.importErrorHint');
      if (!options.silent) {
        pushToast('error', t('settings.importFailed', { msg: message }), 6500);
      }
    }
  } finally {
    flushImportProgress();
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
  void (async () => {
    const [settingsReady] = await Promise.all([
      loadSettings(),
      loadStats(),
      checkPersistence(),
    ]);
    if (settingsReady && !settings.value.initialImportCompleted) {
      await runBrowserImport({ silent: true });
    }
    if (route.query.section === 'import') window.setTimeout(scrollToBackup, 200);
  })();
});

onBeforeUnmount(() => {
  if (progressFrame) cancelAnimationFrame(progressFrame);
});

watch(refreshTick, () => void loadStats());
</script>

<template>
  <div class="settings-shell">
    <div class="mb-2 flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
        <h1 class="text-[26px] font-semibold leading-[1.2] tracking-[-0.025em] text-[#1D1D1F]">{{ t('settings.title') }}</h1>
        <p class="mt-2 text-[13px] leading-[1.6] text-[#86868B]">{{ t('settings.subtitle') }}</p>
      </div>
      <TopBar />
    </div>

    <section class="settings-card" data-settings-section="exclusions">
      <div class="settings-section-head">
        <span class="settings-icon" aria-hidden="true"><Globe class="h-4 w-4" /></span>
        <div class="settings-copy">
          <h2>{{ t('settings.excludeTitle') }}</h2>
          <p>{{ t('settings.excludeDesc') }}</p>
        </div>
      </div>

      <form class="domain-add" @submit.prevent="addDomain">
        <Globe class="domain-add-icon h-4 w-4" aria-hidden="true" />
        <input
          v-model="domainInput"
          class="input"
          :placeholder="t('settings.domainPlaceholder')"
          :aria-label="t('settings.domainAria')"
          data-action="excluded-domain-input"
        />
        <button
          type="submit"
          class="domain-add-button"
          :disabled="addingDomain || !domainInput.trim()"
          :aria-label="t('settings.addExclude')"
          :title="t('settings.addExclude')"
          data-action="add-excluded-domain"
        >
          <Plus class="h-4 w-4" />
        </button>
      </form>

      <ul v-if="settings.excludedDomains.length" class="domain-list">
        <li v-for="domain in settings.excludedDomains" :key="domain" class="domain-row">
          <SiteIcon class="domain-avatar" :domain="domain" size="xs" aria-hidden="true" />
          <span class="domain-name" :title="domain">{{ domain }}</span>
          <button
            class="domain-remove"
            :aria-label="t('settings.removeDomainAria', { domain })"
            :title="t('settings.removeDomainAria', { domain })"
            data-action="remove-excluded-domain"
            @click="removeDomain(domain)"
          >
            <X class="h-3.5 w-3.5" />
          </button>
        </li>
      </ul>
      <p v-else class="settings-empty">{{ t('settings.noExcluded') }}</p>
    </section>

    <section class="settings-card" data-settings-section="browser-import">
      <div class="settings-section-head">
        <span class="settings-icon" aria-hidden="true"><RefreshCw class="h-4 w-4" /></span>
        <div class="settings-copy">
          <h2>{{ t('settings.importTitle') }}</h2>
          <p>{{ t('settings.importDesc') }}</p>
        </div>
      </div>

      <div class="settings-body">
        <div v-if="importing" class="import-controls">
          <span class="import-status" role="status">
            <RefreshCw class="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            {{ t('settings.importing') }}
          </span>
          <button class="btn-subtle import-cancel" data-action="cancel-browser-import" @click="cancelImport">
            {{ t('dash.cancelImport') }}
          </button>
        </div>

        <ProgressBar
          v-if="importProgress"
          class="import-progress"
          :percent="importProgress.percent"
          :message="importProgress.phase === 'search' ? t('dash.importPhaseSearch') : t('dash.importPhaseWrite', { done: importProgress.processed, total: importProgress.total })"
        />

        <p v-else-if="importError" class="import-error" role="alert">
          {{ importError }}
        </p>

        <div class="settings-danger">
          <button
            class="btn-danger-text"
            :disabled="importing || clearing"
            data-action="open-clear-history-dialog"
            @click="clearDialogOpen = true"
          >
            <Trash2 class="h-3.5 w-3.5" />
            {{ t('settings.clearAll') }}
          </button>
        </div>
      </div>
    </section>

    <DiscoverPreferences @changed="refreshData" />

    <div ref="backupAnchor" class="settings-backup-anchor">
      <BackupView class="settings-backup" embedded />
    </div>

    <section class="settings-card" data-settings-section="storage">
      <div class="settings-section-head">
        <span class="settings-icon" aria-hidden="true"><HardDrive class="h-4 w-4" /></span>
        <div class="settings-copy">
          <h2>{{ t('settings.dbTitle') }}</h2>
        </div>
        <button
          class="btn-subtle settings-persist"
          :disabled="storageBusy || storagePersisted === true"
          data-action="request-persistent-storage"
          @click="requestPersistence"
        >
          <ShieldCheck class="h-3.5 w-3.5" />
          {{ storagePersisted ? t('settings.persistProtected') : storageBusy ? t('settings.persistRequesting') : t('settings.persistRequest') }}
        </button>
      </div>

      <dl class="storage-grid">
        <div class="storage-stat">
          <dt>{{ t('settings.historyCount') }}</dt>
          <dd>{{ formatNumber(stats.totalRecords) }}</dd>
        </div>
        <div class="storage-stat">
          <dt>{{ t('settings.localUsage') }}</dt>
          <dd>{{ formatBytes(stats.databaseSizeBytes) }}</dd>
        </div>
      </dl>

      <p class="privacy-note">
        <ShieldCheck class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{{ t('settings.privacyPromise') }}</span>
      </p>
    </section>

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
