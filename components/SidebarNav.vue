<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { LayoutDashboard, History, Compass, Settings, X, ShieldCheck } from 'lucide-vue-next';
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
  { to: '/settings', label: t('nav.settings'), icon: Settings },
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

const isActive = (path: string) => route.path === path || (path === '/settings' && route.path === '/backup');
</script>

<template>
  <div v-if="mobileOpen" class="fixed inset-0 z-30 bg-black/15 lg:hidden" @click="emit('close')" />
  <aside
    class="fixed inset-y-0 left-0 z-40 flex w-[216px] shrink-0 flex-col border-r border-[#E8EEF5] bg-white px-5 pt-7 pb-6 transition-transform duration-200 lg:sticky lg:top-0 lg:bottom-auto lg:h-screen lg:self-start lg:translate-x-0 lg:overflow-y-auto"
    :class="mobileOpen ? 'translate-x-0' : '-translate-x-full'"
  >
    <div class="flex items-center justify-between pb-8">
      <div class="flex items-baseline gap-1.5 text-[17px] text-[#1E293B]" style="font-weight: 650; letter-spacing: -0.02em">
        <span>WebMemory</span>
        <span class="text-[#3B6EC9]">·</span>
      </div>
      <button class="rounded-md p-1 text-[#475569] hover:bg-[#F3F6FB] lg:hidden" :aria-label="t('nav.close')" @click="emit('close')">
        <X class="h-4 w-4" :stroke-width="1.75" />
      </button>
    </div>

    <nav class="flex-1 space-y-1" :aria-label="t('nav.main')">
      <RouterLink
        v-for="item in navItems"
        :key="item.to"
        :to="item.to"
        class="flex h-[42px] items-center gap-2.5 rounded-[8px] px-3 text-[13px] font-medium transition-colors duration-120"
        :class="isActive(item.to) ? 'bg-[#EBF3FE] text-[#3B6EC9]' : 'text-[#5E5D56] hover:bg-[#F3F6FB] hover:text-[#1E293B]'"
        @click="emit('close')"
      >
        <component :is="item.icon" class="h-[17px] w-[17px] shrink-0" :stroke-width="1.75" />
        <span class="flex-1">{{ item.label }}</span>
        <span
          v-if="item.to === '/discover' && unreadUpdates > 0"
          class="rounded px-1.5 text-[11px] font-medium leading-5 text-[#3B6EC9] bg-[#EBF3FE]"
          :title="t('nav.unreadUpdates')"
        >{{ unreadUpdates > 99 ? '99+' : unreadUpdates }}</span>
      </RouterLink>
    </nav>

    <div class="border-t border-[#E8EEF5] pt-4">
      <div class="flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium text-[#1E293B]">
        <ShieldCheck class="h-4 w-4 shrink-0 text-[#3B6EC9]" :stroke-width="1.75" />
        <span>{{ t('nav.privacyBadge') }}</span>
      </div>
      <p class="mt-1 whitespace-nowrap pl-[22px] text-[11px] text-[#64748B]">{{ t('nav.privacySub') }}</p>
    </div>
  </aside>
</template>
