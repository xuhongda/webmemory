<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import {
  LayoutDashboard,
  History,
  Search,
  DatabaseBackup,
  Settings,
  ShieldCheck,
  X,
  HardDrive,
} from 'lucide-vue-next';
import type { AppSettings } from '../types';

const props = defineProps<{
  mobileOpen: boolean;
  settings: AppSettings;
}>();
const emit = defineEmits<{ close: [] }>();
const route = useRoute();

const navItems = [
  { to: '/dashboard', label: 'Dashboard', sub: '今日简报', icon: LayoutDashboard },
  { to: '/history', label: 'History', sub: '历史记录', icon: History },
  { to: '/search', label: 'Search', sub: '全文搜索', icon: Search },
  { to: '/backup', label: 'Backup', sub: '导入与备份', icon: DatabaseBackup },
  { to: '/settings', label: 'Settings', sub: '系统设置', icon: Settings },
];

const isActive = (path: string) => route.path === path;
const statusText = computed(() => (props.settings.recordingEnabled ? '自动记录已开启' : '自动记录已暂停'));
</script>

<template>
  <div
    v-if="mobileOpen"
    class="fixed inset-0 z-30 bg-slate-900/30 backdrop-blur-[1px] lg:hidden"
    @click="emit('close')"
  />
  <aside
    class="fixed inset-y-0 left-0 z-40 flex w-64 shrink-0 flex-col border-r border-slate-200 bg-white transition-transform duration-200 lg:static lg:translate-x-0"
    :class="mobileOpen ? 'translate-x-0' : '-translate-x-full'"
  >
    <div class="flex items-center justify-between px-5 pt-6 pb-5">
      <div class="flex items-center gap-3">
        <div class="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-lg font-bold text-white shadow-sm shadow-blue-200">
          W
        </div>
        <div>
          <div class="text-lg font-semibold tracking-tight text-slate-900">WebMemory</div>
          <div class="text-xs text-slate-400">个人网页浏览记忆</div>
        </div>
      </div>
      <button class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden" aria-label="关闭导航" @click="emit('close')">
        <X class="h-5 w-5" />
      </button>
    </div>

    <nav class="flex-1 space-y-1.5 px-3">
      <RouterLink
        v-for="item in navItems"
        :key="item.to"
        :to="item.to"
        class="group flex items-center gap-3 rounded-xl px-3 py-2.5 transition"
        :class="isActive(item.to) ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'"
        @click="emit('close')"
      >
        <component :is="item.icon" class="h-5 w-5 shrink-0" :class="isActive(item.to) ? 'text-blue-600' : 'text-slate-400 group-hover:text-slate-600'" />
        <div class="min-w-0">
          <div class="text-sm font-medium">{{ item.label }}</div>
          <div class="text-[11px]" :class="isActive(item.to) ? 'text-blue-500/80' : 'text-slate-400'">{{ item.sub }}</div>
        </div>
      </RouterLink>
    </nav>

    <div class="space-y-3 p-4">
      <div class="rounded-xl border border-slate-200 bg-slate-50 p-3">
        <div class="flex items-center gap-2 text-xs font-medium text-slate-700">
          <span class="h-2 w-2 rounded-full" :class="settings.recordingEnabled ? 'bg-emerald-500' : 'bg-amber-500'" />
          {{ statusText }}
        </div>
        <div class="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500">
          <HardDrive class="h-3.5 w-3.5" />
          数据仅保存在当前浏览器
        </div>
      </div>
      <div class="flex items-center gap-1.5 px-1 text-[11px] text-slate-400">
        <ShieldCheck class="h-3.5 w-3.5 text-emerald-500" />
        不上传 · 无账号 · 本地优先
      </div>
    </div>
  </aside>
</template>
