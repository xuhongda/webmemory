<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import type { AppSettings } from '../types';
import { DEFAULT_SETTINGS } from '../types';
import { settingsService } from '../services/settingsService';
import { onDataChanged } from '../utils/events';
import { refreshData } from './state';
import SidebarNav from '../components/SidebarNav.vue';
import TopBar from '../components/TopBar.vue';
import ToastStack from '../components/ToastStack.vue';

const route = useRoute();
const mobileOpen = ref(false);
const settings = ref<AppSettings>({ ...DEFAULT_SETTINGS });
let unsubscribe: (() => void) | null = null;

async function syncSettings() {
  try {
    settings.value = await settingsService.getSettings();
  } catch (error) {
    console.error('[WebMemory] Failed to load settings:', error);
  }
}

onMounted(() => {
  void syncSettings();
  unsubscribe = onDataChanged(() => {
    refreshData();
    void syncSettings();
  });
});

onUnmounted(() => {
  unsubscribe?.();
});
</script>

<template>
  <div class="flex min-h-screen bg-[#FAFBFD] text-[#1E293B]">
    <SidebarNav :mobile-open="mobileOpen" :settings="settings" @close="mobileOpen = false" />
    <div class="flex min-w-0 flex-1 flex-col">
      <TopBar :recording-enabled="settings.recordingEnabled" @open-menu="mobileOpen = true" />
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
