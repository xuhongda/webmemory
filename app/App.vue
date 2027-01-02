<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { onDataChanged, OPEN_MOBILE_MENU_EVENT } from '../utils/events';
import { refreshData } from './state';
import SidebarNav from '../components/SidebarNav.vue';
import ToastStack from '../components/ToastStack.vue';

const route = useRoute();
const mobileOpen = ref(false);
let unsubscribe: (() => void) | null = null;

/**
 * 模块画布（设计基准 docs/design-principles.md）：中性暖白绢底，只微偏色温、不改变明度（都在 96%–97% 极浅区间），
 * 不铺米黄或冷蓝紫；侧栏、顶栏、正文共用同一个 --wm-bg，切换模块时整块画布平滑过渡，不留拼接灰块。
 */
const canvasBg = computed(() => {
  const p = route.path;
  if (p.startsWith('/dashboard')) return '#F6F6F5'; // 我的记忆：中性暖纸白，安静不发黄
  if (p.startsWith('/discover')) return '#F4F6F7'; // 为你发现：极浅雾青白，向外呼吸
  if (p.startsWith('/settings') || p.startsWith('/backup')) return '#F6F6F4'; // 设置：暖石灰白，偏工具台
  return '#F6F6F7'; // 历史与搜索：中性纸白，偏档案流水
});

watch(
  canvasBg,
  (bg) => {
    document.body.style.backgroundColor = bg;
  },
  { immediate: true },
);

function handleOpenMobileMenu() {
  mobileOpen.value = true;
}

onMounted(() => {
  unsubscribe = onDataChanged(() => {
    refreshData();
  });
  window.addEventListener(OPEN_MOBILE_MENU_EVENT, handleOpenMobileMenu);
});

onUnmounted(() => {
  unsubscribe?.();
  window.removeEventListener(OPEN_MOBILE_MENU_EVENT, handleOpenMobileMenu);
});
</script>

<template>
  <div
    class="flex min-h-screen bg-[var(--wm-bg)] text-[#1D1D1F] transition-colors duration-300"
    :style="{ '--wm-bg': canvasBg }"
  >
    <SidebarNav :mobile-open="mobileOpen" @close="mobileOpen = false" />
    <div class="flex min-w-0 flex-1 flex-col">
      <main class="mx-auto w-full max-w-[1120px] flex-1 px-6 pt-8 pb-20 sm:px-10 lg:px-14 lg:pt-10">
        <RouterView v-slot="{ Component }">
          <Transition name="page-fade" mode="out-in">
            <component :is="Component" :key="route.path" />
          </Transition>
        </RouterView>
      </main>
    </div>
    <ToastStack />
  </div>
</template>
