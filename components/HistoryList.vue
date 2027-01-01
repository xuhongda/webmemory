<script setup lang="ts">
import { computed } from 'vue';
import { ExternalLink, Trash2 } from 'lucide-vue-next';
import type { HistoryRecord } from '../types';
import { formatDateTime, formatShortDateTime, getDateGroupLabel } from '../utils/date';
import { openOriginalUrl } from '../app/state';
import HighlightText from './HighlightText.vue';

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
  emptyText: '暂无浏览记录',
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

const palette = [
  'bg-blue-50 text-blue-700',
  'bg-violet-50 text-violet-700',
  'bg-emerald-50 text-emerald-700',
  'bg-amber-50 text-amber-700',
  'bg-rose-50 text-rose-700',
  'bg-cyan-50 text-cyan-700',
];

function avatarClass(domain: string): string {
  let hash = 0;
  for (let i = 0; i < domain.length; i++) hash = (hash * 31 + domain.charCodeAt(i)) >>> 0;
  return palette[hash % palette.length]!;
}

function groupChecked(items: HistoryRecord[]): boolean {
  return items.length > 0 && items.every((item) => item.id !== undefined && props.selectedIds.includes(item.id));
}
</script>

<template>
  <div v-if="records.length === 0" class="py-16 text-center text-sm text-slate-500">
    {{ emptyText }}
  </div>
  <div v-else class="divide-y divide-slate-100">
    <section v-for="group in groups" :key="group.label || 'all'">
      <div v-if="showGroupHeader" class="flex items-center justify-between bg-slate-50/80 px-5 py-2.5 text-xs font-semibold text-slate-600">
        <label class="flex cursor-pointer items-center gap-2.5">
          <input
            v-if="selectable"
            type="checkbox"
            class="h-4 w-4 rounded border-slate-300 text-blue-600 accent-blue-600"
            :checked="groupChecked(group.items)"
            aria-label="选择该日期分组"
            @change="emit('toggleGroup', group.items.map((item) => item.id!).filter((id) => id !== undefined))"
          />
          <span>{{ group.label }}</span>
        </label>
        <span class="font-normal text-slate-400">{{ group.items.length }} 条页面</span>
      </div>

      <article
        v-for="record in group.items"
        :key="record.id ?? record.url"
        class="group flex cursor-pointer items-start gap-3 px-4 py-3.5 transition hover:bg-blue-50/35 sm:px-5"
        :class="record.id !== undefined && selectedIds.includes(record.id) ? 'bg-blue-50/60' : ''"
        @click="openOriginalUrl(record.url)"
      >
        <input
          v-if="selectable"
          type="checkbox"
          class="mt-3 h-4 w-4 shrink-0 rounded border-slate-300 accent-blue-600"
          :checked="record.id !== undefined && selectedIds.includes(record.id)"
          aria-label="选择记录"
          @click.stop
          @change="record.id !== undefined && emit('toggle', record.id)"
        />

        <div class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-semibold uppercase" :class="avatarClass(record.domain)">
          {{ record.domain.charAt(0) || 'W' }}
        </div>

        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h4 class="truncate text-sm font-medium text-slate-900 group-hover:text-blue-700" :title="record.title"><HighlightText :text="record.title" :query="highlightQuery" /></h4>
          </div>
          <a
            :href="record.url"
            target="_blank"
            rel="noopener noreferrer"
            class="mt-1 block truncate text-xs text-slate-500 hover:text-blue-600 hover:underline"
            :title="record.url"
            @click.stop.prevent="openOriginalUrl(record.url)"
          >
            <HighlightText :text="record.url" :query="highlightQuery" />
          </a>
          <div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
            <span class="rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600"><HighlightText :text="record.domain" :query="highlightQuery" /></span>
            <span title="最近访问时间">最近：{{ formatShortDateTime(record.lastVisitTime) }}</span>
            <span title="累计访问次数">访问 {{ record.visitCount }} 次</span>
            <span class="hidden sm:inline" :title="formatDateTime(record.lastVisitTime)">首次记录：{{ formatDateTime(record.firstVisitTime) }}</span>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-1 pt-0.5">
          <button
            class="rounded-lg p-2 text-slate-400 transition hover:bg-blue-50 hover:text-blue-600"
            title="打开网页"
            aria-label="打开网页"
            @click.stop="openOriginalUrl(record.url)"
          >
            <ExternalLink class="h-4 w-4" />
          </button>
          <button
            v-if="deletable"
            class="rounded-lg p-2 text-slate-400 transition hover:bg-red-50 hover:text-red-600"
            title="删除本地记录"
            aria-label="删除此条记录"
            @click.stop="emit('delete', record)"
          >
            <Trash2 class="h-4 w-4" />
          </button>
        </div>
      </article>
    </section>
  </div>
</template>
