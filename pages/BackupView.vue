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
import ProgressBar from '../components/ProgressBar.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';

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
    if (isExportCancelled(error)) pushToast('info', `已取消选择 ${format.toUpperCase()} 保存位置。`);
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
    pushToast('success', `JSON 导出成功：${result.fileName}（${formatBytes(result.byteSize)}）`, 6000);
    count.value = (await historyService.getStats()).totalRecords;
  } catch (error) {
    if (isExportCancelled(error)) pushToast('info', '导出已取消，未写入文件。');
    else pushToast('error', `导出失败：${error instanceof Error ? error.message : String(error)}`, 7000);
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
    pushToast('success', `ZIP 完整备份成功：${result.fileName}（${formatBytes(result.byteSize)}）`, 6500);
  } catch (error) {
    if (isExportCancelled(error)) pushToast('info', 'ZIP 导出已取消，未写入文件。');
    else pushToast('error', `ZIP 导出失败：${error instanceof Error ? error.message : String(error)}`, 7000);
  } finally {
    exportingZip.value = false;
  }
}

async function handleFile(file: File | undefined) {
  if (!file || previewing.value || importing.value) return;
  if (!/\.(json|zip)$/i.test(file.name)) {
    previewError.value = '请选择 .json 或 .zip 格式的 WebMemory 备份文件。';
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
    pushToast('error', `备份预检未通过：${previewError.value}`, 7000);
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
    pushToast('success', `导入完成：新增 ${result.imported} 条，合并更新 ${result.merged} 条。`, 6000);
    refreshData();
  } catch (error) {
    pushToast('error', `导入失败（原数据库已保持不变）：${error instanceof Error ? error.message : String(error)}`, 8000);
  } finally {
    importing.value = false;
  }
}
</script>

<template>
  <div class="space-y-6">
    <div>
      <h1 class="page-title">备份与恢复</h1>
      <p class="muted mt-1">导出全部浏览记忆到自定义位置，或从 JSON / ZIP 备份安全恢复。</p>
    </div>

    <div class="card flex flex-wrap items-center gap-4 p-5">
      <div class="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-600"><Database class="h-5 w-5" /></div>
      <div class="flex-1">
        <div class="font-semibold text-slate-900">{{ info.databaseName }} · Schema v{{ info.schemaVersion }}</div>
        <div class="text-sm text-slate-500">当前共有 {{ formatNumber(count) }} 条本地浏览记录，所有操作均在本机完成。</div>
      </div>
    </div>

    <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <div class="card p-6">
        <div class="flex items-start gap-3">
          <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-600"><FileJson class="h-5 w-5" /></div>
          <div>
            <h2 class="text-base font-semibold text-slate-900">导出 JSON 数据</h2>
            <p class="mt-1 text-sm leading-relaxed text-slate-500">导出全部浏览记录（含停留时长估算字段）与元数据（格式版本、导出时间、Schema 版本、记录数），并附带主题自定义标题、研究目标、状态、页面反馈与已屏蔽主题等洞察元数据。</p>
          </div>
        </div>
        <ul class="mt-4 space-y-1.5 text-xs text-slate-500">
          <li>• 文件名自动附带导出日期与时间</li>
          <li>• 支持系统保存对话框自定义保存位置</li>
          <li>• 不支持直接写入时自动回退到浏览器“另存为”下载</li>
        </ul>
        <button class="btn-primary mt-5 w-full" :disabled="exportingJson || exportingZip" @click="exportJson">
          <FileJson class="h-4 w-4" />
          {{ exportingJson ? '正在导出 JSON…' : '导出 JSON' }}
        </button>
        <ProgressBar v-if="exportingJson || progress.percent > 0" class="mt-4" :percent="progress.percent" :message="progress.message" />
      </div>

      <div class="card p-6">
        <div class="flex items-start gap-3">
          <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-600"><FileArchive class="h-5 w-5" /></div>
          <div>
            <h2 class="text-base font-semibold text-slate-900">导出 ZIP 完整备份</h2>
            <p class="mt-1 text-sm leading-relaxed text-slate-500">打包完整 JSON 数据、备份清单 manifest.json 和数据库信息 database-info.json。</p>
          </div>
        </div>
        <ul class="mt-4 space-y-1.5 text-xs text-slate-500">
          <li class="flex items-center gap-1.5"><ShieldCheck class="h-3.5 w-3.5 text-emerald-500" />内置 SHA-256 数据校验值，恢复时自动核验完整性</li>
          <li>• manifest.json 记录 Schema、Dexie 版本、记录数和总访问次数</li>
          <li>• 压缩归档体积更小，适合长期保存</li>
        </ul>
        <button class="btn-primary mt-5 w-full" :disabled="exportingZip || exportingJson" @click="exportZip">
          <FileArchive class="h-4 w-4" />
          {{ exportingZip ? '正在打包 ZIP…' : '导出 ZIP 完整备份' }}
        </button>
        <ProgressBar v-if="exportingZip || zipProgress.percent > 0" class="mt-4" :percent="zipProgress.percent" :message="zipProgress.message" />
      </div>
    </div>

    <section ref="importSection" id="import-section" class="card space-y-5 p-6">
      <div>
        <div class="flex items-center gap-2.5">
          <Upload class="h-5 w-5 text-blue-600" />
          <h2 class="text-base font-semibold text-slate-900">数据导入与恢复</h2>
        </div>
        <p class="mt-1.5 text-sm text-slate-500">支持 WebMemory 导出的 JSON 和 ZIP 文件。导入前会先完成格式、版本、校验和与去重预检，不通过则不会写入数据库。</p>
      </div>

      <input ref="fileInput" type="file" accept=".json,.zip,application/json,application/zip" class="hidden" @change="onFileInput" />
      <div
        class="flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition"
        :class="isDragging ? 'border-blue-500 bg-blue-50' : 'border-slate-200 bg-slate-50/70 hover:border-blue-300 hover:bg-blue-50/30'"
        role="button"
        tabindex="0"
        aria-label="选择或拖入备份文件"
        @click="!previewing && !importing && fileInput?.click()"
        @keydown.enter.prevent="fileInput?.click()"
        @keydown.space.prevent="fileInput?.click()"
        @dragover.prevent="isDragging = true"
        @dragleave.prevent="isDragging = false"
        @drop.prevent="onDrop"
      >
        <Upload class="h-8 w-8 text-blue-500" />
        <div class="mt-3 text-sm font-semibold text-slate-800">{{ previewing ? '正在验证备份文件…' : '点击选择备份文件，或将文件拖放到这里' }}</div>
        <div class="mt-1 text-xs text-slate-500">支持 .json / .zip，单文件最大 512 MB · 全程不上传</div>
      </div>

      <div v-if="previewError" class="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        <AlertCircle class="mt-0.5 h-4 w-4 shrink-0" />
        <div class="flex-1"><strong>预检未通过（原数据库未做任何修改）</strong><p class="mt-1">{{ previewError }}</p></div>
        <button class="text-xs font-medium underline" @click="previewError = ''">关闭</button>
      </div>

      <div v-if="previewData" class="space-y-5 rounded-2xl border border-blue-200 bg-blue-50/30 p-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 font-semibold text-slate-900">
            <Info class="h-4 w-4 text-blue-600" />
            导入预检通过：{{ previewData.preview.fileName }}
          </div>
          <span class="rounded-lg bg-white px-2.5 py-1 text-xs font-medium uppercase text-blue-700 ring-1 ring-blue-100">{{ previewData.preview.format }}</span>
        </div>

        <dl class="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3 lg:grid-cols-5">
          <div><dt class="text-xs text-slate-500">文件原始记录数</dt><dd class="mt-1 text-lg font-semibold text-slate-800">{{ formatNumber(previewData.preview.recordCount) }}</dd></div>
          <div><dt class="text-xs text-slate-500">去重后有效记录</dt><dd class="mt-1 text-lg font-semibold text-blue-700">{{ formatNumber(previewData.preview.validRecordCount) }}</dd></div>
          <div><dt class="text-xs text-slate-500">与当前库重叠 URL</dt><dd class="mt-1 text-lg font-semibold text-slate-700">{{ formatNumber(previewData.preview.overlapWithExisting ?? 0) }}</dd></div>
          <div><dt class="text-xs text-slate-500">重复 / 无效跳过</dt><dd class="mt-1 text-sm font-medium text-slate-700">{{ previewData.preview.duplicateCount }} / {{ previewData.preview.invalidRecordCount }}</dd></div>
          <div><dt class="text-xs text-slate-500">Schema / 备份格式</dt><dd class="mt-1 text-sm font-medium text-slate-700">v{{ previewData.preview.schemaVersion }} / format v1</dd></div>
        </dl>
        <div class="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500">
          <span v-if="previewData.preview.exportedAt">备份导出时间：{{ previewData.preview.exportedAt }}</span>
          <span v-if="previewData.preview.dateRange">记录时间范围：{{ formatDateTime(previewData.preview.dateRange.min) }} ～ {{ formatDateTime(previewData.preview.dateRange.max) }}</span>
          <span>去重后累计访问次数：{{ formatNumber(previewData.preview.totalVisits) }}</span>
        </div>

        <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label class="flex cursor-pointer items-start gap-3 rounded-xl border bg-white p-4 transition" :class="importMode === 'merge' ? 'border-blue-500 ring-2 ring-blue-500/10' : 'border-slate-200'">
            <input v-model="importMode" type="radio" value="merge" class="mt-1 accent-blue-600" />
            <div>
              <div class="text-sm font-semibold text-slate-900">合并导入（推荐）</div>
              <p class="mt-1 text-xs leading-relaxed text-slate-500">保留现有记录，按 URL 去重合并；相同网页采用最早首次访问、最晚最近访问和较高访问次数。</p>
            </div>
          </label>
          <label class="flex cursor-pointer items-start gap-3 rounded-xl border bg-white p-4 transition" :class="importMode === 'replace' ? 'border-red-500 ring-2 ring-red-500/10' : 'border-slate-200'">
            <input v-model="importMode" type="radio" value="replace" class="mt-1 accent-red-600" />
            <div>
              <div class="text-sm font-semibold text-red-700">清空现有数据后恢复</div>
              <p class="mt-1 text-xs leading-relaxed text-slate-500">在单个原子事务中先清空本地历史再写入备份数据。若写入失败，清空操作也会自动回滚。</p>
            </div>
          </label>
        </div>

        <label class="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
          <input v-model="applyExclusions" type="checkbox" class="h-4 w-4 accent-blue-600" />
          导入时应用当前“排除域名”规则（默认关闭，完整恢复备份原貌）
        </label>

        <div class="flex flex-wrap justify-end gap-2.5">
          <button class="btn-secondary" :disabled="importing" @click="previewData = null">取消</button>
          <button :class="importMode === 'replace' ? 'btn-danger' : 'btn-primary'" :disabled="importing" @click="requestImport">
            {{ importing ? '正在原子写入…' : importMode === 'replace' ? '清空并恢复此备份' : `确认合并导入 ${formatNumber(previewData.preview.validRecordCount)} 条` }}
          </button>
        </div>
      </div>

      <div v-if="importResult" class="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
        <CheckCircle2 class="mt-0.5 h-4 w-4 shrink-0" />
        <div class="flex-1">
          <strong>{{ importResult.mode === 'replace' ? '备份恢复完成' : '合并导入完成' }}</strong>
          <p class="mt-1 text-xs">新增 {{ importResult.imported }} 条，合并更新 {{ importResult.merged }} 条，跳过 {{ importResult.skipped }} 条。最新搜索索引会自动更新。</p>
        </div>
        <button class="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100" title="导入另一文件" aria-label="重置导入状态" @click="importResult = null"><RotateCcw class="h-4 w-4" /></button>
      </div>
    </section>

    <ConfirmDialog
      :open="confirmReplaceOpen"
      title="确认清空现有数据并恢复备份？"
      :description="`现有 ${count} 条本地记录将在事务内替换为备份中的 ${previewData?.preview.validRecordCount ?? 0} 条有效记录。若事务中途失败会自动回滚，但成功后无法恢复被替换的数据。建议先导出当前 JSON 备份。`"
      confirm-text="确认清空并恢复"
      danger
      :loading="importing"
      @cancel="confirmReplaceOpen = false"
      @confirm="executeImport"
    />
  </div>
</template>
