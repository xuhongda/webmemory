<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { Menu, Search, RefreshCw } from 'lucide-vue-next';
import { refreshData, pushToast } from '../app/state';
import { GLOBAL_SEARCH_EVENT } from '../utils/events';
import { historyService } from '../services/historyService';
import { t } from '../i18n';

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
    pushToast('success', t('topbar.refreshed'));
  } catch (error) {
    pushToast('error', t('topbar.refreshFailed', { msg: error instanceof Error ? error.message : String(error) }));
  } finally {
    refreshing.value = false;
  }
}
</script>

<template>
  <header class="sticky top-0 z-20 flex h-14 items-center gap-4 border-b border-[#E6EAF1] bg-[#FAFBFD] px-6 sm:px-10 lg:px-12">
    <button class="rounded-md p-1.5 text-[#5B6573] hover:bg-[#F7F8FA] lg:hidden" :aria-label="t('topbar.openMenu')" @click="emit('openMenu')">
      <Menu class="h-[17px] w-[17px]" :stroke-width="1.75" />
    </button>

    <form class="flex w-full min-w-0 max-w-[560px] items-center gap-2" role="search" @submit.prevent="submitSearch">
      <div class="relative min-w-0 flex-1">
        <Search class="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#5B6573]" :stroke-width="1.75" />
        <input
          v-model="keyword"
          type="search"
          class="input h-9 w-full bg-[#F7F8FA] pl-9 pr-4 text-[13px] !border-transparent focus:!bg-white focus:!border-[#E6EAF1] focus:!shadow-none"
          :placeholder="t('topbar.searchPlaceholder')"
          :aria-label="t('topbar.searchAria')"
        />
      </div>
      <button type="submit" class="btn-secondary !h-9 shrink-0 !px-4" data-action="topbar-search">{{ t('topbar.searchButton') }}</button>
    </form>

    <div class="ml-auto flex items-center gap-3">
      <button
        class="rounded-md p-1.5 text-[#5B6573] transition-colors hover:bg-[#F7F8FA] hover:text-[#202733]"
        :title="t('topbar.refreshTitle')"
        :aria-label="t('topbar.refreshAria')"
        :disabled="refreshing"
        @click="refreshNow"
      >
        <RefreshCw class="h-4 w-4" :stroke-width="1.75" :class="refreshing ? 'animate-spin' : ''" />
      </button>
    </div>
  </header>
</template>
