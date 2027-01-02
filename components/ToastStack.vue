<script setup lang="ts">
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-vue-next';
import { toasts, removeToast, type ToastItem } from '../app/state';
import { t } from '../i18n';

async function runAction(toast: ToastItem): Promise<void> {
  const action = toast.action;
  removeToast(toast.id);
  await action?.run();
}
</script>

<template>
  <div class="pointer-events-none fixed top-20 right-4 z-50 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2">
    <TransitionGroup name="toast">
      <div
        v-for="toast in toasts"
        :key="toast.id"
        class="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-[#E5EAF3] bg-white p-3.5 text-sm shadow-[0_16px_36px_-22px_rgba(16,24,40,0.38)]"
        :class="toast.type === 'error' ? '!border-[#F1C9C4]' : toast.type === 'info' ? '!border-[#D5E1FA]' : ''"
      >
        <CheckCircle2 v-if="toast.type === 'success'" class="mt-0.5 h-4 w-4 shrink-0 text-[#98A2B3]" />
        <AlertCircle v-else-if="toast.type === 'error'" class="mt-0.5 h-4 w-4 shrink-0 text-[#C04B43]" />
        <Info v-else class="mt-0.5 h-4 w-4 shrink-0 text-[#2E5FE0]" />
        <div class="flex-1 leading-relaxed text-[#344054]">{{ toast.message }}</div>
        <button
          v-if="toast.action"
          class="shrink-0 rounded-full border border-[#D5E1FA] bg-[#F5F8FF] px-2.5 py-1 text-xs font-bold text-[#244FC4] transition-colors hover:bg-[#EAF1FF]"
          @click="runAction(toast)"
        >{{ toast.action.label }}</button>
        <button class="rounded-full p-0.5 text-[#98A2B3] transition-colors hover:bg-[#F2F5FA] hover:text-[#344054]" :aria-label="t('common.close')" @click="removeToast(toast.id)">
          <X class="h-4 w-4" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.toast-enter-active,
.toast-leave-active {
  transition: all 0.2s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}
</style>
