<script setup lang="ts">
import { computed } from 'vue';
import { Trash2, Bell } from 'lucide-vue-next';
import type { HistoryRecord } from '../types';
import { formatDateTime, formatShortDateTime, getDateGroupLabel } from '../utils/date';
import { openOriginalUrl } from '../app/state';
import { trackPageInteractively } from '../utils/trackPage';
import { t } from '../i18n';
import HighlightText from './HighlightText.vue';
import SiteIcon from './ui/SiteIcon.vue';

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
  <div v-if="records.length === 0" class="py-20 text-center text-[13px] text-[#86868B]">
    {{ resolvedEmptyText }}
  </div>
  <div v-else>
    <section v-for="group in groups" :key="group.label || 'all'">
      <div v-if="showGroupHeader" class="flex items-center justify-between px-4 pb-1 pt-5 text-[11.5px] font-medium text-[#86868B] sm:px-5">
        <label class="flex cursor-pointer items-center gap-2.5">
          <input
            v-if="selectable"
            type="checkbox"
            class="h-3.5 w-3.5 rounded-[4px] border-black/15 accent-[#2E5FE0]"
            :checked="groupChecked(group.items)"
            :aria-label="t('historyList.selectGroup')"
            @change="emit('toggleGroup', group.items.map((item) => item.id!).filter((id) => id !== undefined))"
          />
          <span>{{ group.label }}</span>
        </label>
        <span class="font-normal tabular-nums text-[#A1A1A6]">{{ t('historyList.itemsCount', { n: group.items.length }) }}</span>
      </div>

      <article
        v-for="record in group.items"
        :key="record.id ?? record.url"
        data-tracked-page-row
        class="group flex cursor-pointer items-start gap-3 px-3 py-2.5 transition-colors duration-120 hover:bg-[#F5F5F7] sm:px-4"
        :class="record.id !== undefined && selectedIds.includes(record.id) ? 'bg-[#F0F0F3]' : ''"
        @click="openOriginalUrl(record.url)"
      >
        <input
          v-if="selectable"
          type="checkbox"
          class="mt-2 h-3.5 w-3.5 shrink-0 rounded-[4px] border-black/15 accent-[#2E5FE0]"
          :checked="record.id !== undefined && selectedIds.includes(record.id)"
          :aria-label="t('historyList.selectRecord')"
          @click.stop
          @change="record.id !== undefined && emit('toggle', record.id)"
        />

        <SiteIcon size="xs" quiet class="mt-1" :url="record.url" :domain="record.domain" />
        <div class="min-w-0 flex-1">
          <h4 class="truncate text-[13.5px] font-medium leading-[1.5] text-[#1D1D1F]" :title="record.title">
            <HighlightText :text="record.title" :query="highlightQuery" />
          </h4>
          <a
            :href="record.url"
            target="_blank"
            rel="noopener noreferrer"
            class="mt-0.5 block truncate text-[11.5px] text-[#86868B] hover:text-[#2E5FE0] hover:underline hover:underline-offset-2"
            :title="record.url"
            @click.stop.prevent="openOriginalUrl(record.url)"
          >
            <HighlightText :text="record.url" :query="highlightQuery" />
          </a>
          <div class="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-[#A1A1A6]">
            <span class="text-[#86868B]"><HighlightText :text="record.domain" :query="highlightQuery" /></span>
            <span aria-hidden="true">·</span>
            <span :title="formatDateTime(record.lastVisitTime)">{{ formatShortDateTime(record.lastVisitTime) }}</span>
            <span :title="t('historyList.visitCountTitle')">{{ t('historyList.visitCount', { n: record.visitCount }) }}</span>
            <span v-if="variantCount(record) > 1" :title="t('historyList.variantsTitle')">
              {{ t('historyList.variants', { n: variantCount(record) - 1 }) }}
            </span>
          </div>
        </div>

        <div class="row-actions flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
          <button
            class="rounded-[7px] p-1.5 text-[#A1A1A6] transition-colors hover:bg-black/[0.05] hover:text-[#1D1D1F]"
            :title="t('historyList.trackTitle')"
            :aria-label="t('historyList.trackAria')"
            @click.stop="trackPageInteractively(record.url, 60)"
          >
            <Bell class="h-[15px] w-[15px]" :stroke-width="1.6" />
          </button>
          <button
            v-if="deletable"
            class="rounded-[7px] p-1.5 text-[#A1A1A6] transition-colors hover:bg-[#FF3B30]/10 hover:text-[#D70015]"
            :title="t('historyList.deleteTitle')"
            :aria-label="t('historyList.deleteAria')"
            @click.stop="emit('delete', record)"
          >
            <Trash2 class="h-[15px] w-[15px]" :stroke-width="1.6" />
          </button>
        </div>
      </article>
    </section>
  </div>
</template>
