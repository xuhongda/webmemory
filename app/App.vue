<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import type { AppSettings } from '../types';
import { DEFAULT_SETTINGS } from '../types';
import { settingsService } from '../services/settingsService';
import { onDataChanged } from '../utils/events';
import { refreshData } from './state';
import SidebarNav from '../components/SidebarNav.vue';
import TopBar from '../components/TopBar.vue';
import ToastStack from '../components/ToastStack.vue';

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
  <div class="flex min-h-screen bg-slate-50">
    <SidebarNav :mobile-open="mobileOpen" :settings="settings" @close="mobileOpen = false" />
    <div class="flex min-w-0 flex-1 flex-col">
      <TopBar :recording-enabled="settings.recordingEnabled" @open-menu="mobileOpen = true" />
      <main class="mx-auto w-full max-w-[1440px] flex-1 p-4 sm:p-6 lg:p-8">
        <RouterView />
      </main>
    </div>
    <ToastStack />
  </div>
</template>
