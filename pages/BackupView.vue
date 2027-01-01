<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { FileJson, FileArchive, Database, ShieldCheck, Upload, AlertCircle, CheckCircle2, RotateCcw, Info } from 'lucide-vue-next';
import type { ExportProgress, ImportMode, ImportResult, ValidatedImport } from '../types';
import { historyService } from '../services/historyService';
import { exportService } from '../services/exportService';
import { importService } from '../services/importService';
import { isExportCancelled } from '../backup/fileSave';
import { pushToast, refreshData } from '../app/state';
import { formatBytes, formatNumber } from '../utils/format';
import { formatDateTime } from '../utils/date';
import { t } from '../i18n';
import ProgressBar from '../components/ProgressBar.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';

withDefaults(defineProps<{ embedded?: boolean }>(), { embedded: false });
const route = useRoute();
const info = historyService.getDatabaseInfo();
const count = ref(0);
const exportingJson = ref(false);
const exportingZip = ref(false);
const progress = ref<ExportProgress>({ phase: 'preparing', percent: 0, message: '' });
const zipProgress = ref<ExportProgress>({ phase: 'preparing', percent: 0, message: '' });

const fileInput = ref<HTMLInputElement | null>(null);
const importSection = ref<HTMLElement | null>(null);
const isDragging = ref(false);
const previewing = ref(false);
const previewData = ref<ValidatedImport | null>(null);
const previewError = ref('');
const importMode = ref<ImportMode>('merge');
const applyExclusions = ref(false);
const importing = ref(false);
const importResult = ref<ImportResult | null>(null);
const confirmReplaceOpen = ref(false);

onMounted(async () => {
  count.value = (await historyService.getStats()).totalRecords;
  if (route.query.section === 'import') {
    window.setTimeout(() => importSection.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
  }
});

async function chooseTargetSafely(format: 'json' | 'zip') {
  try {
    return await exportService.chooseTarget(format);
  } catch (error) {
    if (isExportCancelled(error)) pushToast('info', t('backup.cancelledTarget', { format: format.toUpperCase() }));
    else pushToast('error', error instanceof Error ? error.message : String(error));
    return null;
  }
}

async function exportJson() {
  const target = await chooseTargetSafely('json');
  if (!target) return;
  exportingJson.value = true;
  try {
    const result = await exportService.exportJsonToTarget(target, (value) => {
      progress.value = value;
    });
    pushToast('success', t('backup.jsonSuccess', { name: result.fileName, size: formatBytes(result.byteSize) }), 6000);
    count.value = (await historyService.getStats()).totalRecords;
  } catch (error) {
    if (isExportCancelled(error)) pushToast('info', t('backup.exportCancelled'));
    else pushToast('error', t('backup.exportFailed', { msg: error instanceof Error ? error.message : String(error) }), 7000);
  } finally {
    exportingJson.value = false;
  }
}

async function exportZip() {
  const target = await chooseTargetSafely('zip');
  if (!target) return;
  exportingZip.value = true;
  try {
    const result = await exportService.exportZipToTarget(target, (value) => {
      zipProgress.value = value;
    });
    pushToast('success', t('backup.zipSuccess', { name: result.fileName, size: formatBytes(result.byteSize) }), 6500);
  } catch (error) {
    if (isExportCancelled(error)) pushToast('info', t('backup.zipCancelled'));
    else pushToast('error', t('backup.zipFailed', { msg: error instanceof Error ? error.message : String(error) }), 7000);
  } finally {
    exportingZip.value = false;
  }
}

async function handleFile(file: File | undefined) {
  if (!file || previewing.value || importing.value) return;
  if (!/\.(json|zip)$/i.test(file.name)) {
    previewError.value = t('backup.badFormat');
    return;
  }
  previewing.value = true;
  previewError.value = '';
  previewData.value = null;
  importResult.value = null;
  try {
    previewData.value = await importService.previewFile(file);
  } catch (error) {
    previewError.value = error instanceof Error ? error.message : String(error);
    pushToast('error', t('backup.precheckToast', { msg: previewError.value }), 7000);
  } finally {
    previewing.value = false;
    if (fileInput.value) fileInput.value.value = '';
  }
}

function onFileInput(event: Event) {
  const target = event.target as HTMLInputElement;
  void handleFile(target.files?.[0]);
}

function onDrop(event: DragEvent) {
  isDragging.value = false;
  void handleFile(event.dataTransfer?.files?.[0]);
}

function requestImport() {
  if (!previewData.value) return;
  if (importMode.value === 'replace') {
    confirmReplaceOpen.value = true;
  } else {
    void executeImport();
  }
}

async function executeImport() {
  if (!previewData.value) return;
  importing.value = true;
  try {
    const result = await importService.commit(previewData.value, importMode.value, applyExclusions.value);
    importResult.value = result;
    previewData.value = null;
    confirmReplaceOpen.value = false;
    count.value = (await historyService.getStats()).totalRecords;
    pushToast('success', t('backup.importSuccess', { imported: result.imported, merged: result.merged }), 6000);
    refreshData();
  } catch (error) {
    pushToast('error', t('backup.importFailed', { msg: error instanceof Error ? error.message : String(error) }), 8000);
  } finally {
    importing.value = false;
  }
}
</script>

<template>
  <div :class="embedded ? 'space-y-4' : 'space-y-6'">
    <div v-if="!embedded">
      <h1 class="page-title">{{ t('backup.title') }}</h1>
      <p class="muted mt-1">{{ t('backup.subtitle') }}</p>
    </div>

    <div v-else class="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 pb-2.5">
      <h2 class="text-base font-semibold text-slate-900">{{ t('backup.title') }}</h2>
      <span class="text-xs text-slate-400">{{ t('backup.summary', { n: formatNumber(count) }) }}</span>
    </div>

    <div v-if="!embedded" class="card flex flex-wrap items-center gap-4 p-5">
      <div class="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-600"><Database class="h-5 w-5" /></div>
      <div class="flex-1">
        <div class="font-semibold text-slate-900">{{ info.databaseName }} · Schema v{{ info.schemaVersion }}</div>
        <div class="text-sm text-slate-500">{{ t('backup.dbSummary', { n: formatNumber(count) }) }}</div>
      </div>
    </div>

    <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <div class="card p-6">
        <div class="flex items-start gap-3">
          <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600"><FileJson class="h-5 w-5" /></div>
          <div>
            <h2 class="text-base font-semibold text-slate-900">{{ t('backup.jsonTitle') }}</h2>
            <p class="mt-1 text-sm leading-relaxed text-slate-500">{{ t('backup.jsonDesc') }}</p>
          </div>
        </div>
        <ul class="mt-4 space-y-1.5 text-xs text-slate-500">
          <li>{{ t('backup.jsonNote1') }}</li>
          <li>{{ t('backup.jsonNote2') }}</li>
          <li>{{ t('backup.jsonNote3') }}</li>
        </ul>
        <button class="btn-primary mt-5 w-full" :disabled="exportingJson || exportingZip" @click="exportJson">
          <FileJson class="h-4 w-4" />
          {{ exportingJson ? t('backup.exportingJson') : t('backup.exportJson') }}
        </button>
        <ProgressBar v-if="exportingJson || progress.percent > 0" class="mt-4" :percent="progress.percent" :message="progress.message" />
      </div>

      <div class="card p-6">
        <div class="flex items-start gap-3">
          <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-600"><FileArchive class="h-5 w-5" /></div>
          <div>
            <h2 class="text-base font-semibold text-slate-900">{{ t('backup.zipTitle') }}</h2>
            <p class="mt-1 text-sm leading-relaxed text-slate-500">{{ t('backup.zipDesc') }}</p>
          </div>
        </div>
        <ul class="mt-4 space-y-1.5 text-xs text-slate-500">
          <li class="flex items-center gap-1.5"><ShieldCheck class="h-3.5 w-3.5 text-emerald-500" />{{ t('backup.zipNote1') }}</li>
          <li>{{ t('backup.zipNote2') }}</li>
          <li>{{ t('backup.zipNote3') }}</li>
        </ul>
        <button class="btn-primary mt-5 w-full" :disabled="exportingZip || exportingJson" @click="exportZip">
          <FileArchive class="h-4 w-4" />
          {{ exportingZip ? t('backup.exportingZip') : t('backup.exportZip') }}
        </button>
        <ProgressBar v-if="exportingZip || zipProgress.percent > 0" class="mt-4" :percent="zipProgress.percent" :message="zipProgress.message" />
      </div>
    </div>

    <section ref="importSection" id="import-section" class="card space-y-5 p-6">
      <div>
        <div class="flex items-center gap-2.5">
          <Upload class="h-5 w-5 text-blue-600" />
          <h2 class="text-base font-semibold text-slate-900">{{ t('backup.importTitle') }}</h2>
        </div>
        <p class="mt-1.5 text-sm text-slate-500">{{ t('backup.importDesc') }}</p>
      </div>

      <input ref="fileInput" type="file" accept=".json,.zip,application/json,application/zip" class="hidden" @change="onFileInput" />
      <div
        class="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition"
        :class="isDragging ? 'border-blue-500 bg-blue-50' : 'border-slate-200 bg-slate-50/70 hover:border-blue-300 hover:bg-blue-50/30'"
        role="button"
        tabindex="0"
        :aria-label="t('backup.dropAria')"
        @click="!previewing && !importing && fileInput?.click()"
        @keydown.enter.prevent="fileInput?.click()"
        @keydown.space.prevent="fileInput?.click()"
        @dragover.prevent="isDragging = true"
        @dragleave.prevent="isDragging = false"
        @drop.prevent="onDrop"
      >
        <Upload class="h-8 w-8 text-blue-500" />
        <div class="mt-3 text-sm font-semibold text-slate-800">{{ previewing ? t('backup.validating') : t('backup.dropHint') }}</div>
        <div class="mt-1 text-xs text-slate-500">{{ t('backup.dropSub') }}</div>
      </div>

      <div v-if="previewError" class="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" />
        <div class="flex-1"><strong>{{ t('backup.precheckFailed') }}</strong><p class="mt-1">{{ previewError }}</p></div>
        <button class="text-xs font-medium underline" @click="previewError = ''">{{ t('common.close') }}</button>
      </div>

      <div v-if="previewData" class="space-y-5 rounded-2xl border border-blue-200 bg-blue-50/30 p-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 font-semibold text-slate-900">
            <Info class="h-4 w-4 text-blue-600" />
            {{ t('backup.precheckOk', { name: previewData.preview.fileName }) }}
          </div>
          <span class="rounded-lg bg-white px-2.5 py-1 text-xs font-medium uppercase text-blue-700 ring-1 ring-blue-100">{{ previewData.preview.format }}</span>
        </div>

        <dl class="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3 lg:grid-cols-5">
          <div><dt class="text-xs text-slate-500">{{ t('backup.fileRecords') }}</dt><dd class="mt-1 text-lg font-semibold text-slate-800">{{ formatNumber(previewData.preview.recordCount) }}</dd></div>
          <div><dt class="text-xs text-slate-500">{{ t('backup.validRecords') }}</dt><dd class="mt-1 text-lg font-semibold text-blue-700">{{ formatNumber(previewData.preview.validRecordCount) }}</dd></div>
          <div><dt class="text-xs text-slate-500">{{ t('backup.overlap') }}</dt><dd class="mt-1 text-lg font-semibold text-slate-700">{{ formatNumber(previewData.preview.overlapWithExisting ?? 0) }}</dd></div>
          <div><dt class="text-xs text-slate-500">{{ t('backup.skippedDup') }}</dt><dd class="mt-1 text-sm font-medium text-slate-700">{{ previewData.preview.duplicateCount }} / {{ previewData.preview.invalidRecordCount }}</dd></div>
          <div><dt class="text-xs text-slate-500">{{ t('backup.schemaFormat') }}</dt><dd class="mt-1 text-sm font-medium text-slate-700">v{{ previewData.preview.schemaVersion }} / format v1</dd></div>
        </dl>
        <div class="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500">
          <span v-if="previewData.preview.exportedAt">{{ t('backup.exportedAt', { time: previewData.preview.exportedAt }) }}</span>
          <span v-if="previewData.preview.dateRange">{{ t('backup.dateRange', { start: formatDateTime(previewData.preview.dateRange.min), end: formatDateTime(previewData.preview.dateRange.max) }) }}</span>
          <span>{{ t('backup.totalVisits', { n: formatNumber(previewData.preview.totalVisits) }) }}</span>
        </div>

        <div v-if="previewData.discover" class="flex flex-wrap gap-x-4 gap-y-1 rounded-xl bg-white px-3.5 py-2.5 text-xs text-slate-600 ring-1 ring-blue-100">
          <span class="font-medium text-slate-700">{{ t('backup.attachedData') }}</span>
          <span>{{ t('backup.favCount', { n: previewData.discover.favorites.length }) }}</span>
          <span>{{ t('backup.feedCount', { n: previewData.discover.feeds.length }) }}</span>
          <span>{{ t('backup.pageCount', { n: previewData.discover.trackedPages.length }) }}</span>
          <span class="text-slate-400">{{ t('backup.mergeNote') }}</span>
        </div>

        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label class="flex cursor-pointer items-start gap-3 rounded-xl border bg-white p-4 transition" :class="importMode === 'merge' ? 'border-blue-500 ring-2 ring-blue-500/10' : 'border-slate-200'">
            <input v-model="importMode" type="radio" value="merge" class="mt-1 accent-blue-600" />
            <div>
              <div class="text-sm font-semibold text-slate-900">{{ t('backup.mergeTitle') }}</div>
              <p class="mt-1 text-xs leading-relaxed text-slate-500">{{ t('backup.mergeDesc') }}</p>
            </div>
          </label>
          <label class="flex cursor-pointer items-start gap-3 rounded-xl border bg-white p-4 transition" :class="importMode === 'replace' ? 'border-red-500 ring-2 ring-red-500/10' : 'border-slate-200'">
            <input v-model="importMode" type="radio" value="replace" class="mt-1 accent-red-600" />
            <div>
              <div class="text-sm font-semibold text-red-700">{{ t('backup.replaceTitle') }}</div>
              <p class="mt-1 text-xs leading-relaxed text-slate-500">{{ t('backup.replaceDesc') }}</p>
            </div>
          </label>
        </div>

        <label class="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
          <input v-model="applyExclusions" type="checkbox" class="h-4 w-4 accent-blue-600" />
          {{ t('backup.applyExclusions') }}
        </label>

        <div class="flex flex-wrap justify-end gap-2.5">
          <button class="btn-secondary" :disabled="importing" @click="previewData = null">{{ t('common.cancel') }}</button>
          <button :class="importMode === 'replace' ? 'btn-danger' : 'btn-primary'" :disabled="importing" @click="requestImport">
            {{ importing ? t('backup.writing') : importMode === 'replace' ? t('backup.clearAndRestore') : t('backup.confirmMerge', { n: formatNumber(previewData.preview.validRecordCount) }) }}
          </button>
        </div>
      </div>

      <div v-if="importResult" class="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
        <CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0" />
        <div class="flex-1">
          <strong>{{ importResult.mode === 'replace' ? t('backup.replaceDone') : t('backup.mergeDone') }}</strong>
          <p class="mt-1 text-xs">{{ t('backup.resultDetail', { imported: importResult.imported, merged: importResult.merged, skipped: importResult.skipped }) }}</p>
        </div>
        <button class="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100" :title="t('backup.importAnother')" :aria-label="t('backup.resetAria')" @click="importResult = null"><RotateCcw class="h-4 w-4" /></button>
      </div>
    </section>

    <ConfirmDialog
      :open="confirmReplaceOpen"
      :title="t('backup.confirmClearTitle')"
      :description="t('backup.confirmClearDesc', { count, valid: previewData?.preview.validRecordCount ?? 0 })"
      :confirm-text="t('backup.confirmClearAction')"
      danger
      :loading="importing"
      @cancel="confirmReplaceOpen = false"
      @confirm="executeImport"
    />
  </div>
</template>
