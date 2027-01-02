<script setup lang="ts">
import { computed } from 'vue';
import { ExternalLink, Trash2, Bell } from 'lucide-vue-next';
import type { HistoryRecord } from '../types';
import { formatDateTime, formatShortDateTime, getDateGroupLabel } from '../utils/date';
import { toneFor } from '../utils/tone';
import { openOriginalUrl } from '../app/state';
import { trackPageInteractively } from '../utils/trackPage';
import { t } from '../i18n';
import HighlightText from './HighlightText.vue';
import ShareUrlButton from './ShareUrlButton.vue';

const props = withDefaults(defineProps<{
  records: HistoryRecord[];
  selectable?: boolean;
  selectedIds?: number[];
  showGroupHeader?: boolean;
  emptyText?: string;
  deletable?: boolean;
  highlightQuery?: string;
}>(), {
  selectable: false,
  selectedIds: () => [],
  showGroupHeader: true,
  emptyText: '',
  deletable: true,
  highlightQuery: '',
});

const emit = defineEmits<{
  toggle: [id: number];
  toggleGroup: [ids: number[]];
  delete: [record: HistoryRecord];
}>();

interface HistoryGroup {
  label: string;
  items: HistoryRecord[];
}

const groups = computed<HistoryGroup[]>(() => {
  const map = new Map<string, HistoryRecord[]>();
  for (const record of props.records) {
    const label = props.showGroupHeader ? getDateGroupLabel(record.lastVisitTime) : '';
    const list = map.get(label) ?? [];
    list.push(record);
    map.set(label, list);
  }
  return Array.from(map.entries()).map(([label, items]) => ({ label, items }));
});

const resolvedEmptyText = computed(() => props.emptyText || t('historyList.empty'));

function variantCount(record: HistoryRecord): number {
  const variants = (record as HistoryRecord & { variants?: number }).variants;
  return typeof variants === 'number' && variants > 0 ? variants : 1;
}

function groupChecked(items: HistoryRecord[]): boolean {
  return items.length > 0 && items.every((item) => item.id !== undefined && props.selectedIds.includes(item.id));
}
</script>

<template>
  <div v-if="records.length === 0" class="py-16 text-center text-sm text-slate-500">
    {{ resolvedEmptyText }}
  </div>
  <div v-else class="divide-y divide-slate-100">
    <section v-for="group in groups" :key="group.label || 'all'">
      <div v-if="showGroupHeader" class="flex items-center justify-between border-t border-[#E6EAF1] bg-transparent px-4 py-2.5 text-[12px] font-medium text-[#5B6573] first:border-t-0 sm:px-5">
        <label class="flex cursor-pointer items-center gap-2.5">
          <input
            v-if="selectable"
            type="checkbox"
            class="h-4 w-4 rounded border-slate-300 text-blue-600 accent-blue-600"
            :checked="groupChecked(group.items)"
            :aria-label="t('historyList.selectGroup')"
            @change="emit('toggleGroup', group.items.map((item) => item.id!).filter((id) => id !== undefined))"
          />
          <span>{{ group.label }}</span>
        </label>
        <span class="font-normal text-slate-400">{{ t('historyList.itemsCount', { n: group.items.length }) }}</span>
      </div>

      <article
        v-for="record in group.items"
        :key="record.id ?? record.url"
        data-tracked-page-row
        class="group flex cursor-pointer items-start gap-3 border-t border-[#E6EAF1] px-4 py-4 transition-colors duration-120 hover:bg-[#F7F8FA] sm:px-5"
        :class="record.id !== undefined && selectedIds.includes(record.id) ? '!bg-[#F2F4F7]' : ''"
        @click="openOriginalUrl(record.url)"
      >
        <input
          v-if="selectable"
          type="checkbox"
          class="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 accent-[#3568D4]"
          :checked="record.id !== undefined && selectedIds.includes(record.id)"
          :aria-label="t('historyList.selectRecord')"
          @click.stop
          @change="record.id !== undefined && emit('toggle', record.id)"
        />

        <span class="history-favicon" :data-tone="toneFor(record.domain)" aria-hidden="true">
          {{ record.domain.charAt(0).toUpperCase() }}
        </span>
        <div class="min-w-0 flex-1">
          <h4 class="truncate text-[14px] font-medium leading-[1.5] text-[#202733] group-hover:text-[#3568D4]" :title="record.title"><HighlightText :text="record.title" :query="highlightQuery" /></h4>
          <a
            :href="record.url"
            target="_blank"
            rel="noopener noreferrer"
            class="mt-0.5 block truncate text-[12px] text-[#5B6573] hover:text-[#3568D4] hover:underline hover:underline-offset-2"
            :title="record.url"
            @click.stop.prevent="openOriginalUrl(record.url)"
          >
            <HighlightText :text="record.url" :query="highlightQuery" />
          </a>
          <div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[#5B6573]">
            <span class="text-[#5B6573]"><HighlightText :text="record.domain" :query="highlightQuery" /></span>
            <span>·</span>
            <span :title="t('historyList.lastVisitTitle')">{{ t('historyList.lastVisit', { time: formatShortDateTime(record.lastVisitTime) }) }}</span>
            <span :title="t('historyList.visitCountTitle')">{{ t('historyList.visitCount', { n: record.visitCount }) }}</span>
            <span
              v-if="variantCount(record) > 1"
              class="rounded bg-[#F7F8FA] px-1.5 py-0.5 text-[11px] text-[#5B6573]"
              :title="t('historyList.variantsTitle')"
            >{{ t('historyList.variants', { n: variantCount(record) - 1 }) }}</span>
            <span class="hidden sm:inline" :title="formatDateTime(record.lastVisitTime)">{{ t('historyList.firstRecorded', { time: formatDateTime(record.firstVisitTime) }) }}</span>
          </div>
        </div>

        <div class="row-actions flex shrink-0 items-center gap-1 pt-0.5">
          <button
            class="rounded-lg p-2 text-slate-400 transition hover:bg-amber-50 hover:text-amber-600"
            :title="t('historyList.trackTitle')"
            :aria-label="t('historyList.trackAria')"
            @click.stop="trackPageInteractively(record.url, 60)"
          >
            <Bell class="h-4 w-4" />
          </button>
          <ShareUrlButton
            :url="record.url"
            :title="record.title"
            :domain="record.domain"
            class="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          />
          <button
            class="rounded-lg p-2 text-slate-400 transition hover:bg-[#F2F4F7] hover:text-blue-600"
            :title="t('historyList.openTitle')"
            :aria-label="t('historyList.openAria')"
            @click.stop="openOriginalUrl(record.url)"
          >
            <ExternalLink class="h-4 w-4" />
          </button>
          <button
            v-if="deletable"
            class="rounded-lg p-2 text-slate-400 transition hover:bg-[#F2F4F7] hover:text-red-600"
            :title="t('historyList.deleteTitle')"
            :aria-label="t('historyList.deleteAria')"
            @click.stop="emit('delete', record)"
          >
            <Trash2 class="h-4 w-4" />
          </button>
        </div>
      </article>
    </section>
  </div>
</template>
