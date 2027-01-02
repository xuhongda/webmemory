<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { LayoutDashboard, History, Compass, X } from 'lucide-vue-next';
import { trackingService } from '../services/trackingService';
import { refreshTick } from '../app/state';
import { t } from '../i18n';

defineProps<{
  mobileOpen: boolean;
}>();
const emit = defineEmits<{ close: [] }>();
const route = useRoute();

const navItems = computed(() => [
  { to: '/dashboard', label: t('nav.dashboard'), icon: LayoutDashboard },
  { to: '/history', label: t('nav.history'), icon: History },
  { to: '/discover', label: t('nav.discover'), icon: Compass },
]);

const unreadUpdates = ref(0);
async function loadUnread() {
  try {
    unreadUpdates.value = await trackingService.repository.countUnreadUpdates();
  } catch {
    unreadUpdates.value = 0;
  }
}
onMounted(loadUnread);
watch(() => route.fullPath, loadUnread);
watch(refreshTick, loadUnread);

const isActive = (path: string) => route.path === path;
</script>

<template>
  <div v-if="mobileOpen" class="fixed inset-0 z-30 bg-black/15 lg:hidden" @click="emit('close')" />
  <aside
    class="fixed inset-y-0 left-0 z-40 flex w-[208px] shrink-0 flex-col bg-[var(--wm-bg)] px-4 pt-8 pb-6 transition-[transform,background-color] duration-200 lg:sticky lg:top-0 lg:bottom-auto lg:h-screen lg:self-start lg:translate-x-0 lg:overflow-y-auto"
    :class="mobileOpen ? 'translate-x-0' : '-translate-x-full'"
  >
    <div class="flex items-center justify-between px-3 pb-8">
      <div class="flex items-baseline gap-1 text-[16px] text-[#1D1D1F]" style="font-weight: 650; letter-spacing: -0.022em">
        <span>WebMemory</span>
      </div>
      <button class="rounded-md p-1 text-[#6E6E73] hover:bg-black/5 lg:hidden" :aria-label="t('nav.close')" @click="emit('close')">
        <X class="h-4 w-4" :stroke-width="1.6" />
      </button>
    </div>

    <nav class="flex-1 space-y-1.5" :aria-label="t('nav.main')">
      <RouterLink
        v-for="item in navItems"
        :key="item.to"
        :to="item.to"
        class="flex h-10 items-center gap-3 rounded-[10px] px-3 text-[13.5px] transition-colors duration-150"
        :class="isActive(item.to)
          ? 'bg-white font-semibold text-[#1D1D1F] shadow-[0_1px_2px_rgba(0,0,0,0.05)]'
          : 'font-medium text-[#6E6E73] hover:bg-black/[0.04] hover:text-[#1D1D1F]'"
        @click="emit('close')"
      >
        <component :is="item.icon" class="h-[16px] w-[16px] shrink-0" :stroke-width="1.6" />
        <span class="flex-1">{{ item.label }}</span>
        <span
          v-if="item.to === '/discover' && unreadUpdates > 0"
          class="text-[11px] font-medium tabular-nums text-[#86868B]"
          :title="t('nav.unreadUpdates')"
        >{{ unreadUpdates > 99 ? '99+' : unreadUpdates }}</span>
      </RouterLink>
    </nav>
  </aside>
</template>
