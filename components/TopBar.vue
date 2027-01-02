<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Menu, Search, RefreshCw, Settings } from 'lucide-vue-next';
import { refreshData, pushToast } from '../app/state';
import { GLOBAL_SEARCH_EVENT } from '../utils/events';
import { historyService } from '../services/historyService';
import { t } from '../i18n';

const emit = defineEmits<{ openMenu: [] }>();
const router = useRouter();
const route = useRoute();
const keyword = ref('');
const refreshing = ref(false);
const isSettingsActive = computed(() => route.path === '/settings' || route.path === '/backup');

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
    pushToast('success', t('topbar.refreshed'));
  } catch (error) {
    pushToast('error', t('topbar.refreshFailed', { msg: error instanceof Error ? error.message : String(error) }));
  } finally {
    refreshing.value = false;
  }
}
</script>

<template>
  <header class="sticky top-0 z-20 border-b border-[#E7DECF] bg-[rgba(251,246,236,0.88)] backdrop-blur-xl">
    <div class="mx-auto flex h-14 w-full max-w-[1240px] items-center gap-4 px-6 sm:px-10 lg:px-12">
    <button class="rounded-md p-1.5 text-[#5B6573] hover:bg-[#F7F8FA] lg:hidden" :aria-label="t('topbar.openMenu')" @click="emit('openMenu')">
      <Menu class="h-[17px] w-[17px]" :stroke-width="1.75" />
    </button>

    <form class="flex w-full min-w-0 max-w-[560px] items-center" role="search" @submit.prevent="submitSearch">
      <div class="relative min-w-0 flex-1">
        <Search class="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#948775]" :stroke-width="1.75" />
        <input
          v-model="keyword"
          type="search"
          class="input h-9 w-full rounded-full bg-[#F1E8DA] pl-9 pr-4 text-[13px] !border-transparent focus:!bg-[#FFFDF8] focus:!border-[#DFD1BC] focus:!shadow-[0_0_0_3px_rgba(53,104,212,0.10),inset_0_1px_2px_rgba(83,62,32,0.04)]"
          :placeholder="t('topbar.searchPlaceholder')"
          :aria-label="t('topbar.searchAria')"
          data-action="topbar-search"
        />
      </div>
    </form>

    <div class="ml-auto flex items-center gap-3">
      <button
        class="rounded-full p-2 text-[#948775] transition-all hover:bg-[#F6ECDF] hover:text-[#29231B] hover:shadow-[inset_0_0_0_1px_#E7DCCB]"
        :title="t('topbar.refreshTitle')"
        :aria-label="t('topbar.refreshAria')"
        :disabled="refreshing"
        @click="refreshNow"
      >
        <RefreshCw class="h-4 w-4" :stroke-width="1.75" :class="refreshing ? 'animate-spin' : ''" />
      </button>
      <RouterLink
        to="/settings"
        class="rounded-full p-2 transition-all"
        :class="isSettingsActive
          ? 'bg-[#FFFDF8] text-[#2856B8] shadow-[0_5px_14px_-9px_rgba(83,62,32,0.55),inset_0_0_0_1px_#E7DCCB]'
          : 'text-[#948775] hover:bg-[#F6ECDF] hover:text-[#29231B] hover:shadow-[inset_0_0_0_1px_#E7DCCB]'"
        :title="t('nav.settings')"
        :aria-label="t('nav.settings')"
        :aria-current="isSettingsActive ? 'page' : undefined"
        data-action="open-settings"
      >
        <Settings class="h-4 w-4" :stroke-width="1.75" />
      </RouterLink>
    </div>
    </div>
  </header>
</template>
