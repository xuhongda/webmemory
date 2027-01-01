<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { Plus, Trash2, ShieldCheck, Database, Download, Upload, HardDrive, X, RefreshCw } from 'lucide-vue-next';
import type { AppSettings, HistoryStats } from '../types';
import { DEFAULT_SETTINGS } from '../types';
import { DEXIE_LIBRARY_VERSION } from '../database/db';
import { settingsService } from '../services/settingsService';
import { historyService } from '../services/historyService';
import { importBrowserHistory } from '../services/browserImportService';
import { pushToast, refreshData, refreshTick } from '../app/state';
import { formatBytes, formatNumber } from '../utils/format';
import ConfirmDialog from '../components/ConfirmDialog.vue';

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
    pushToast('error', `读取设置失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

const busyAttention = ref(false);
async function toggleAttentionTracking() {
  busyAttention.value = true;
  try {
    settings.value = await settingsService.setAttentionTracking(!settings.value.attentionTrackingEnabled);
    pushToast('success', settings.value.attentionTrackingEnabled ? '已开启前台停留时长统计。' : '已关闭前台停留时长统计。');
  } catch (err) {
    pushToast('error', `更新设置失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    busyAttention.value = false;
  }
}

async function toggleRecording() {
  busySetting.value = true;
  try {
    settings.value = await settingsService.toggleRecording(!settings.value.recordingEnabled);
    pushToast('success', settings.value.recordingEnabled ? '已开启自动浏览记录。' : '已暂停自动浏览记录。');
  } catch (err) {
    pushToast('error', `更新设置失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    busySetting.value = false;
  }
}

async function addDomain() {
  if (!domainInput.value.trim()) return;
  try {
    settings.value = await settingsService.addExcludedDomain(domainInput.value);
    domainInput.value = '';
    pushToast('success', '已加入排除域名列表。');
  } catch (err) {
    pushToast('error', err instanceof Error ? err.message : String(err));
  }
}

async function removeDomain(domain: string) {
  try {
    settings.value = await settingsService.removeExcludedDomain(domain);
    pushToast('success', `已移除 ${domain} 的排除规则（已保存的历史不会自动删除）。`);
  } catch (err) {
    pushToast('error', `移除失败：${err instanceof Error ? err.message : String(err)}`);
  }
}

async function runBrowserImport() {
  importing.value = true;
  try {
    const result = await importBrowserHistory(importDays.value === 0 ? null : importDays.value);
    pushToast('success', `导入完成：读取 ${result.fetched} 条，新增 ${result.added} 条，更新 ${result.updated} 条，排除 ${result.skippedExcluded} 条。`, 6500);
    refreshData();
  } catch (err) {
    pushToast('error', `浏览器历史导入失败：${err instanceof Error ? err.message : String(err)}`, 6500);
  } finally {
    importing.value = false;
  }
}

async function clearAll() {
  clearing.value = true;
  try {
    await historyService.clearAll();
    clearDialogOpen.value = false;
    pushToast('success', '已清除 WebMemory 中的全部浏览记录（系统设置保留）。');
    refreshData();
  } catch (err) {
    pushToast('error', `清除失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    clearing.value = false;
  }
}

async function requestPersistence() {
  storageBusy.value = true;
  try {
    if (!navigator.storage?.persist) throw new Error('当前浏览器不支持持久化存储申请接口。');
    storagePersisted.value = await navigator.storage.persist();
    pushToast(
      storagePersisted.value ? 'success' : 'info',
      storagePersisted.value ? '浏览器已授权持久化存储，降低磁盘紧张时被自动清理的风险。' : '浏览器未授予持久化存储，数据仍保存在本地，建议定期导出备份。',
    );
  } catch (err) {
    pushToast('error', `申请持久化存储失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    storageBusy.value = false;
  }
}

onMounted(load);
watch(refreshTick, load);
</script>

<template>
  <div class="space-y-6">
    <div>
      <h1 class="page-title">系统设置</h1>
      <p class="muted mt-1">控制自动采集、隐私排除规则、数据清理与本地存储。</p>
    </div>

    <div class="card p-6">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div class="flex items-start gap-3">
          <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600"><ShieldCheck class="h-5 w-5" /></div>
          <div>
            <h2 class="text-base font-semibold text-slate-900">自动浏览记录</h2>
            <p class="mt-1 text-sm text-slate-500">开启后后台自动监听新访问网页，并每 1 分钟执行一次增量对账以补齐延迟生成的网页标题并防止休眠遗漏。</p>
          </div>
        </div>
        <button
          role="switch"
          aria-label="自动浏览记录"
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
          <h3 class="text-sm font-semibold text-slate-900">前台停留时长估算（用于价值分与深度阅读分析）</h3>
          <p class="mt-1 text-xs leading-relaxed text-slate-500">
            结合当前活动标签页、窗口焦点与系统空闲状态（60 秒无操作视为离开）估算有效阅读时间。数据只写入本地记录的 totalDwellMs 字段。
          </p>
        </div>
        <button
          role="switch"
          aria-label="前台停留时长估算"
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
        <label class="block text-sm font-semibold text-slate-900">排除指定域名</label>
        <p class="mt-1 text-xs text-slate-500">匹配域名及其子域名。例如添加 example.com 会同时排除 news.example.com；暂停排除只影响后续采集。</p>
        <form class="mt-3 flex flex-wrap gap-2" @submit.prevent="addDomain">
          <input v-model="domainInput" class="input min-w-56 flex-1" placeholder="输入域名，例如 example.com" aria-label="排除域名" />
          <button type="submit" class="btn-primary"><Plus class="h-4 w-4" />添加排除</button>
        </form>
        <div v-if="settings.excludedDomains.length > 0" class="mt-3 flex flex-wrap gap-2">
          <span v-for="domain in settings.excludedDomains" :key="domain" class="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-700">
            {{ domain }}
            <button class="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-red-600" :aria-label="`移除 ${domain}`" @click="removeDomain(domain)">
              <X class="h-3.5 w-3.5" />
            </button>
          </span>
        </div>
        <p v-else class="mt-3 text-xs text-slate-400">当前没有排除域名。</p>
      </div>
    </div>

    <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <div class="card p-6">
        <div class="flex items-center gap-2 text-base font-semibold text-slate-900">
          <RefreshCw class="h-4.5 w-4.5 text-blue-600" />
          浏览器历史初始化导入
        </div>
        <p class="mt-2 text-sm leading-relaxed text-slate-500">读取 Chrome / Edge 已有历史并合并。数据范围受浏览器历史保留策略限制。</p>
        <div class="mt-4 flex flex-wrap gap-2">
          <select v-model.number="importDays" class="input flex-1" :disabled="importing" aria-label="导入范围">
            <option :value="7">最近 7 天</option>
            <option :value="30">最近 30 天</option>
            <option :value="90">最近 90 天</option>
            <option :value="365">最近 1 年</option>
            <option :value="0">全部可用历史</option>
          </select>
          <button class="btn-primary" :disabled="importing" @click="runBrowserImport">{{ importing ? '导入中…' : '立即导入' }}</button>
        </div>
      </div>

      <div class="card p-6">
        <div class="flex items-center gap-2 text-base font-semibold text-slate-900">
          <Database class="h-4.5 w-4.5 text-blue-600" />
          备份、导入与清理
        </div>
        <p class="mt-2 text-sm text-slate-500">定期导出 JSON 或 ZIP 备份，防止浏览器清理本地数据造成丢失。</p>
        <div class="mt-4 flex flex-wrap gap-2">
          <RouterLink to="/backup" class="btn-primary"><Download class="h-4 w-4" />数据导出</RouterLink>
          <RouterLink :to="{ path: '/backup', query: { section: 'import' } }" class="btn-secondary"><Upload class="h-4 w-4" />数据导入</RouterLink>
          <button class="btn-danger-ghost ml-auto" @click="clearDialogOpen = true"><Trash2 class="h-4 w-4" />清除全部记录</button>
        </div>
      </div>
    </div>

    <div class="card p-6">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div class="flex items-center gap-2 text-base font-semibold text-slate-900">
          <HardDrive class="h-4.5 w-4.5 text-blue-600" />
          数据库与本地存储
        </div>
        <button class="btn-secondary" :disabled="storageBusy || storagePersisted === true" @click="requestPersistence">
          {{ storagePersisted ? '已获得持久化存储保护' : storageBusy ? '申请中…' : '申请持久化存储保护' }}
        </button>
      </div>
      <dl class="mt-4 grid grid-cols-2 gap-4 text-sm sm:grid-cols-3 lg:grid-cols-6">
        <div><dt class="text-xs text-slate-400">数据库名</dt><dd class="mt-1 font-medium text-slate-700">{{ info.databaseName }}</dd></div>
        <div><dt class="text-xs text-slate-400">数据库 Schema</dt><dd class="mt-1 font-medium text-slate-700">v{{ info.schemaVersion }}</dd></div>
        <div><dt class="text-xs text-slate-400">Dexie.js</dt><dd class="mt-1 font-medium text-slate-700">v{{ DEXIE_LIBRARY_VERSION }}</dd></div>
        <div><dt class="text-xs text-slate-400">历史记录数</dt><dd class="mt-1 font-medium text-slate-700">{{ formatNumber(stats.totalRecords) }}</dd></div>
        <div><dt class="text-xs text-slate-400">数据表</dt><dd class="mt-1 font-medium text-slate-700">{{ info.tables.join(', ') }}</dd></div>
        <div><dt class="text-xs text-slate-400">本地占用</dt><dd class="mt-1 font-medium text-slate-700">{{ formatBytes(stats.databaseSizeBytes) }}</dd></div>
      </dl>
      <p class="mt-4 flex items-center gap-1.5 text-xs text-slate-500">
        <ShieldCheck class="h-3.5 w-3.5 text-emerald-500" />
        隐私承诺：不上传浏览记录、不调用外部 AI API、不要求注册账号。
      </p>
    </div>

    <ConfirmDialog
      :open="clearDialogOpen"
      title="清除全部本地浏览记录？"
      :description="`当前数据库中的 ${stats.totalRecords} 条浏览记录将被永久删除，域名排除等设置会保留。此操作不可撤销，请先导出备份！`"
      confirm-text="确认全部清除"
      danger
      :loading="clearing"
      @cancel="clearDialogOpen = false"
      @confirm="clearAll"
    />
  </div>
</template>
