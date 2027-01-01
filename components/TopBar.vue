<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { Menu, Search, RefreshCw, Clock } from 'lucide-vue-next';
import { refreshData, pushToast } from '../app/state';
import { GLOBAL_SEARCH_EVENT } from '../utils/events';
import { historyService } from '../services/historyService';
import { formatDateTime } from '../utils/date';

defineProps<{ recordingEnabled: boolean }>();
const emit = defineEmits<{ openMenu: [] }>();
const router = useRouter();
const keyword = ref('');
const refreshing = ref(false);

async function submitSearch() {
  const query = keyword.value.trim();
  if (router.currentRoute.value.path === '/search') {
    window.dispatchEvent(new CustomEvent<string>(GLOBAL_SEARCH_EVENT, { detail: query }));
    return;
  }
  await router.push({ path: '/search', query: query ? { q: query } : {} });
}

async function refreshNow() {
  refreshing.value = true;
  try {
    await historyService.getSettings();
    refreshData();
    pushToast('success', `数据已刷新（${formatDateTime(Date.now())}）`);
  } catch (error) {
    pushToast('error', `刷新失败：${error instanceof Error ? error.message : String(error)}`);
  } finally {
    refreshing.value = false;
  }
}
</script>

<template>
  <header class="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur-md sm:px-6">
    <button class="rounded-lg p-2 text-slate-600 hover:bg-slate-100 lg:hidden" aria-label="打开导航" @click="emit('openMenu')">
      <Menu class="h-5 w-5" />
    </button>

    <form class="relative max-w-xl flex-1" @submit.prevent="submitSearch">
      <Search class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
      <input
        v-model="keyword"
        type="search"
        class="input w-full bg-slate-50 py-2 pl-10 pr-20 focus:bg-white"
        placeholder="搜索网页标题、URL 或域名…"
        aria-label="全局搜索"
      />
      <button
        type="submit"
        class="absolute top-1/2 right-2 -translate-y-1/2 rounded-lg bg-white px-2.5 py-1 text-xs font-medium text-slate-600 shadow-xs ring-1 ring-slate-200 hover:bg-slate-50"
      >
        搜索
      </button>
    </form>

    <div class="ml-auto flex items-center gap-3">
      <div class="hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium md:flex" :class="recordingEnabled ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'">
        <Clock class="h-3.5 w-3.5" />
        {{ recordingEnabled ? '正在记录' : '记录已暂停' }}
      </div>
      <button class="btn-secondary !px-2.5" title="刷新当前页面数据" aria-label="刷新数据" :disabled="refreshing" @click="refreshNow">
        <RefreshCw class="h-4 w-4" :class="refreshing ? 'animate-spin' : ''" />
      </button>
    </div>
  </header>
</template>
