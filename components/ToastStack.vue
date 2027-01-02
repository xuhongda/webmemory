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
        class="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-[#E7DECF] bg-gradient-to-b from-[#FFFDF8] to-[#FAF2E7] p-3.5 text-sm shadow-[0_14px_34px_-20px_rgba(83,62,32,0.48),inset_0_1px_0_rgba(255,255,255,0.92)]"
        :class="toast.type === 'error' ? '!border-[#ECCFC9]' : toast.type === 'info' ? '!border-[#D5E1F7]' : ''"
      >
        <CheckCircle2 v-if="toast.type === 'success'" class="mt-0.5 h-4 w-4 shrink-0 text-[#948775]" />
        <AlertCircle v-else-if="toast.type === 'error'" class="mt-0.5 h-4 w-4 shrink-0 text-[#C0524B]" />
        <Info v-else class="mt-0.5 h-4 w-4 shrink-0 text-[#3568D4]" />
        <div class="flex-1 leading-relaxed text-[#4C4438]">{{ toast.message }}</div>
        <button
          v-if="toast.action"
          class="shrink-0 rounded-full border border-[#D5E1F7] bg-gradient-to-b from-[#F8FBFF] to-[#E9F0FD] px-2.5 py-1 text-xs font-bold text-[#2856B8] transition-all hover:shadow-[0_4px_10px_-7px_rgba(47,86,184,0.5)]"
          @click="runAction(toast)"
        >{{ toast.action.label }}</button>
        <button class="rounded-full p-0.5 text-[#A99B87] transition-colors hover:bg-[#F1E7D8] hover:text-[#5B5042]" :aria-label="t('common.close')" @click="removeToast(toast.id)">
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
