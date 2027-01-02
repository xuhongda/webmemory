<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Menu, Search, Settings } from 'lucide-vue-next';
import { GLOBAL_SEARCH_EVENT, OPEN_MOBILE_MENU_EVENT } from '../utils/events';
import { t } from '../i18n';

/**
 * 页面标题行右侧的内联操作组（不做常驻通栏吸顶条）：
 * 移动端菜单按钮（仅窄屏） + 灰色填充搜索胶囊 + 低对比设置齿轮。
 * 首页首屏已有主搜索框，传 :show-search="false" 避免同屏重复两个搜索框。
 */
const props = withDefaults(defineProps<{ showSearch?: boolean }>(), { showSearch: true });

const router = useRouter();
const route = useRoute();
const keyword = ref('');
const inputRef = ref<HTMLInputElement | null>(null);
const isSettingsActive = () => route.path === '/settings' || route.path === '/backup';

async function submitSearch() {
  const query = keyword.value.trim();
  if (router.currentRoute.value.path === '/search') {
    window.dispatchEvent(new CustomEvent<string>(GLOBAL_SEARCH_EVENT, { detail: query }));
    return;
  }
  await router.push({ path: '/search', query: query ? { q: query } : {} });
}

function openMobileMenu() {
  window.dispatchEvent(new CustomEvent(OPEN_MOBILE_MENU_EVENT));
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (props.showSearch && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    inputRef.value?.focus();
    inputRef.value?.select();
  }
}

onMounted(() => window.addEventListener('keydown', onGlobalKeydown));
onUnmounted(() => window.removeEventListener('keydown', onGlobalKeydown));
</script>

<template>
  <div class="flex shrink-0 items-center gap-1.5">
    <button
      type="button"
      class="flex h-8 w-8 items-center justify-center rounded-full text-[#6E6E73] transition-colors hover:bg-black/[0.05] hover:text-[#1D1D1F] lg:hidden"
      :aria-label="t('topbar.openMenu')"
      @click="openMobileMenu"
    >
      <Menu class="h-4 w-4" :stroke-width="1.7" />
    </button>

    <form
      v-if="showSearch"
      class="flex h-8 w-[164px] items-center rounded-full bg-black/[0.05] transition-[background-color,box-shadow] duration-150 focus-within:bg-white focus-within:shadow-[0_0_0_3px_rgba(46,95,224,0.12)] sm:w-[196px] xl:w-[216px]"
      role="search"
      @submit.prevent="submitSearch"
    >
      <input
        ref="inputRef"
        v-model="keyword"
        type="search"
        class="h-full min-w-0 flex-1 rounded-full border-0 bg-transparent pr-1 pl-3.5 text-[12.5px] text-[#1D1D1F] outline-none placeholder:text-[#86868B] [&::-webkit-search-cancel-button]:appearance-none"
        :placeholder="t('topbar.searchInlinePlaceholder')"
        :title="t('topbar.searchPlaceholder')"
        :aria-label="t('topbar.searchAria')"
        data-action="topbar-search"
      />
      <button
        type="submit"
        class="mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[#86868B] transition-colors hover:bg-black/[0.06] hover:text-[#1D1D1F]"
        :aria-label="t('topbar.searchButton')"
        :title="t('topbar.searchButton')"
      >
        <Search class="h-3.5 w-3.5" :stroke-width="1.8" />
      </button>
    </form>

    <RouterLink
      to="/settings"
      class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors"
      :class="isSettingsActive()
        ? 'bg-black/[0.07] text-[#1D1D1F]'
        : 'text-[#86868B] hover:bg-black/[0.05] hover:text-[#1D1D1F]'"
      :title="t('nav.settings')"
      :aria-label="t('nav.settings')"
      :aria-current="isSettingsActive() ? 'page' : undefined"
      data-action="open-settings"
    >
      <Settings class="h-4 w-4" :stroke-width="1.65" />
    </RouterLink>
  </div>
</template>
