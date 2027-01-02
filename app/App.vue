<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { onDataChanged } from '../utils/events';
import { refreshData } from './state';
import SidebarNav from '../components/SidebarNav.vue';
import TopBar from '../components/TopBar.vue';
import ToastStack from '../components/ToastStack.vue';

const route = useRoute();
const mobileOpen = ref(false);
let unsubscribe: (() => void) | null = null;

onMounted(() => {
  unsubscribe = onDataChanged(() => {
    refreshData();
  });
});

onUnmounted(() => {
  unsubscribe?.();
});
</script>

<template>
  <div class="flex min-h-screen bg-[#F5EFE5] text-[#29231B]">
    <SidebarNav :mobile-open="mobileOpen" @close="mobileOpen = false" />
    <div class="flex min-w-0 flex-1 flex-col">
      <TopBar @open-menu="mobileOpen = true" />
      <main class="mx-auto w-full max-w-[1240px] flex-1 px-6 pt-[38px] pb-16 sm:px-10 lg:px-12">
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
