<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { X, ExternalLink, CheckCheck, Plus, Minus } from 'lucide-vue-next';
import type { DiffLine } from '../analysis/contentParser';
import { buildTextDiff } from '../analysis/contentParser';
import type { PageUpdateRecord, UpdateDiff } from '../types';
import { trackingService } from '../services/trackingService';
import { openOriginalUrl, pushToast } from '../app/state';
import { formatDateTime } from '../utils/date';
import { t } from '../i18n';
import ShareUrlButton from './ShareUrlButton.vue';

const props = defineProps<{ update: PageUpdateRecord }>();
const emit = defineEmits<{ close: []; changed: [] }>();

const loading = ref(true);
const diff = ref<UpdateDiff | null>(null);
const markedRead = ref(props.update.read);
const marking = ref(false);

const diffLines = computed<DiffLine[]>(() => {
  const before = diff.value?.before?.text;
  const after = diff.value?.after?.text;
  if (!before || !after) return [];
  return buildTextDiff(before, after, 160);
});

const hasSnapshots = computed(() => Boolean(diff.value?.before && diff.value?.after));
const important = computed(() => props.update.important !== false);

onMounted(async () => {
  try {
    diff.value = await trackingService.getUpdateDiff(props.update);
  } catch (err) {
    pushToast('error', t('updateModal.readFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    loading.value = false;
  }
});

async function markRead() {
  if (markedRead.value || marking.value || props.update.id === undefined) return;
  marking.value = true;
  try {
    await trackingService.markUpdatesRead([props.update.id]);
    markedRead.value = true;
    emit('changed');
  } catch (err) {
    pushToast('error', t('updateModal.markFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    marking.value = false;
  }
}
</script>

<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" :aria-label="t('updateModal.title')">
    <div class="card flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden p-0 shadow-xl">
      <div class="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="rounded-md px-2 py-0.5 text-[11px] font-semibold"
              :class="important ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600'"
            >{{ important ? t('updateModal.important') : t('updateModal.normal') }}</span>
            <span class="text-xs text-slate-400">{{ formatDateTime(update.changedAt) }}</span>
          </div>
          <h2 class="mt-1.5 truncate text-base font-semibold text-slate-900" :title="update.title">{{ update.title }}</h2>
          <p class="mt-0.5 truncate text-xs text-slate-400" :title="update.url">{{ update.url }}</p>
        </div>
        <button class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600" :aria-label="t('updateModal.closeAria')" @click="emit('close')">
          <X class="h-4 w-4" />
        </button>
      </div>

      <div class="flex-1 space-y-4 overflow-y-auto px-6 py-5">
        <section>
          <h3 class="text-xs font-semibold uppercase tracking-wide text-slate-400">{{ t('updateModal.summary') }}</h3>
          <p class="mt-1.5 rounded-xl bg-slate-50 px-3.5 py-3 text-sm leading-relaxed text-slate-700">{{ update.summary }}</p>
        </section>

        <div v-if="loading" class="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-400">{{ t('updateModal.loadingDiff') }}</div>

        <template v-else>
          <div v-if="diff?.added.length || diff?.removed.length" class="grid grid-cols-1 gap-3 md:grid-cols-2">
            <section v-if="diff?.added.length" class="rounded-xl border border-emerald-100 bg-emerald-50/50 p-3.5">
              <h3 class="flex items-center gap-1.5 text-xs font-semibold text-emerald-800"><Plus class="h-3.5 w-3.5" />{{ t('updateModal.added') }}</h3>
              <ul class="mt-2 space-y-1.5 text-xs leading-relaxed text-emerald-900">
                <li v-for="(line, idx) in diff.added" :key="`add-${idx}`">· {{ line }}</li>
              </ul>
            </section>
            <section v-if="diff?.removed.length" class="rounded-xl border border-rose-100 bg-rose-50/50 p-3.5">
              <h3 class="flex items-center gap-1.5 text-xs font-semibold text-rose-800"><Minus class="h-3.5 w-3.5" />{{ t('updateModal.removed') }}</h3>
              <ul class="mt-2 space-y-1.5 text-xs leading-relaxed text-rose-900">
                <li v-for="(line, idx) in diff.removed" :key="`rem-${idx}`">· {{ line }}</li>
              </ul>
            </section>
          </div>

          <section v-if="diffLines.length">
            <h3 class="text-xs font-semibold uppercase tracking-wide text-slate-400">{{ t('updateModal.diffTitle') }}</h3>
            <div class="mt-2 max-h-[320px] overflow-y-auto rounded-xl border border-slate-200 bg-white font-mono text-xs leading-relaxed">
              <div
                v-for="(line, idx) in diffLines"
                :key="`${idx}-${line.type}`"
                class="flex gap-2 px-3 py-1"
                :class="line.type === 'added' ? 'bg-emerald-50 text-emerald-900' : line.type === 'removed' ? 'bg-rose-50 text-rose-900' : 'text-slate-600'"
              >
                <span class="w-4 shrink-0 select-none text-center font-semibold">{{ line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' ' }}</span>
                <span class="whitespace-pre-wrap break-words">{{ line.text }}</span>
              </div>
            </div>
          </section>

          <div v-else-if="!hasSnapshots" class="rounded-xl border border-dashed border-slate-200 p-5 text-center text-xs leading-relaxed text-slate-400">
            {{ t('updateModal.noSnapshot') }}
          </div>
        </template>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-6 py-3.5">
        <button v-if="!markedRead" class="btn-secondary !py-1.5 !text-xs" :disabled="marking" @click="markRead">
          <CheckCheck class="h-3.5 w-3.5" />{{ marking ? t('updateModal.marking') : t('updateModal.markRead') }}
        </button>
        <span v-else class="text-xs text-slate-400">{{ t('updateModal.read') }}</span>
        <div class="flex items-center gap-2">
          <ShareUrlButton :url="update.url" :title="update.title" label class="btn-secondary !py-1.5 !text-xs" />
          <button class="btn-secondary !py-1.5 !text-xs" @click="openOriginalUrl(update.url)">
            <ExternalLink class="h-3.5 w-3.5" />{{ t('updateModal.openOriginal') }}
          </button>
          <button class="btn-secondary !py-1.5 !text-xs" @click="emit('close')">{{ t('common.close') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>
