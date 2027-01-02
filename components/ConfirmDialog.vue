<script setup lang="ts">
import { AlertTriangle } from 'lucide-vue-next';
import { t } from '../i18n';

withDefaults(defineProps<{
  open: boolean;
  title: string;
  description: string;
  confirmText?: string;
  danger?: boolean;
  loading?: boolean;
}>(), {
  confirmText: '',
  danger: false,
  loading: false,
});

const emit = defineEmits<{ confirm: []; cancel: [] }>();
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-4 backdrop-blur-[1px]" @click.self="!loading && emit('cancel')">
      <div role="dialog" aria-modal="true" :aria-label="title" class="card w-full max-w-md p-6 shadow-xl">
        <div class="flex items-start gap-3">
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" :class="danger ? 'bg-[#F2F4F7] text-red-600' : 'bg-[#F2F4F7] text-blue-600'">
            <AlertTriangle class="h-5 w-5" />
          </div>
          <div>
            <h3 class="text-base font-semibold text-slate-900">{{ title }}</h3>
            <p class="mt-2 text-sm leading-relaxed text-slate-600">{{ description }}</p>
          </div>
        </div>
        <div class="mt-6 flex justify-end gap-2.5">
          <button class="btn-secondary" :disabled="loading" @click="emit('cancel')">{{ t('common.cancel') }}</button>
          <button :class="danger ? 'btn-danger' : 'btn-primary'" :disabled="loading" @click="emit('confirm')">
            {{ loading ? t('common.processing') : confirmText || t('common.confirm') }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
