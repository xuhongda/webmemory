<script setup lang="ts">
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-vue-next';
import { toasts, removeToast } from '../app/state';
import { t } from '../i18n';
</script>

<template>
  <div class="pointer-events-none fixed top-20 right-4 z-50 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2">
    <TransitionGroup name="toast">
      <div
        v-for="toast in toasts"
        :key="toast.id"
        class="pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-white p-3.5 text-sm shadow-lg"
        :class="toast.type === 'success' ? 'border-emerald-200' : toast.type === 'error' ? 'border-red-200' : 'border-blue-200'"
      >
        <CheckCircle2 v-if="toast.type === 'success'" class="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
        <AlertCircle v-else-if="toast.type === 'error'" class="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
        <Info v-else class="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
        <div class="flex-1 leading-relaxed text-slate-700">{{ toast.message }}</div>
        <button class="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600" :aria-label="t('common.close')" @click="removeToast(toast.id)">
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
