<script setup lang="ts">
import { computed } from 'vue';
import { Clock, FileStack, Repeat2, ChevronRight } from 'lucide-vue-next';
import type { TopicBundle } from '../types';
import { formatDuration } from '../utils/format';

const props = defineProps<{ bundle: TopicBundle }>();
const emit = defineEmits<{ open: [bundle: TopicBundle]; openUrl: [url: string] }>();

const keyPages = computed(() => props.bundle.pages.filter((p) => !p.isSearchPage).slice(0, 2));

const statusLabel = computed(() => {
  if (props.bundle.topic.status === 'paused') return { text: '已暂停', cls: 'bg-amber-50 text-amber-700' };
  if (props.bundle.topic.status === 'archived') return { text: '已归档', cls: 'bg-slate-100 text-slate-500' };
  return null;
});

function formatDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
</script>

<template>
  <article class="card flex flex-col justify-between p-5 transition hover:border-blue-200 hover:shadow-sm" data-topic-card>
    <div>
      <div class="flex items-start justify-between gap-3">
        <button class="min-w-0 text-left" @click="emit('open', bundle)">
          <h3 class="line-clamp-2 text-base font-semibold text-slate-900 hover:text-blue-700">{{ bundle.topic.title }}</h3>
        </button>
        <span v-if="statusLabel" class="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium" :class="statusLabel.cls">{{ statusLabel.text }}</span>
      </div>

      <div v-if="bundle.topic.keywords.length" class="mt-2.5 flex flex-wrap gap-1.5">
        <span v-for="kw in bundle.topic.keywords.slice(0, 4)" :key="kw" class="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">{{ kw }}</span>
      </div>

      <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
        <span class="inline-flex items-center gap-1"><FileStack class="h-3.5 w-3.5 text-slate-400" />{{ bundle.topic.uniqueUrlCount }} 个去重网页</span>
        <span class="inline-flex items-center gap-1"><Clock class="h-3.5 w-3.5 text-slate-400" />{{ bundle.topic.totalDwellMs > 0 ? formatDuration(bundle.topic.totalDwellMs) : `${bundle.topic.pageCount} 次访问` }}</span>
        <span v-if="bundle.topic.unresolvedSearches > 0" class="inline-flex items-center gap-1 rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700">
          <Repeat2 class="h-3 w-3" />重复检索 {{ bundle.topic.unresolvedSearches }}
        </span>
      </div>

      <p v-if="bundle.topic.goalNote" class="mt-2.5 line-clamp-2 rounded-lg bg-blue-50/50 px-2.5 py-1.5 text-xs text-blue-800">目标：{{ bundle.topic.goalNote }}</p>

      <div v-if="keyPages.length" class="mt-3 space-y-1 border-t border-slate-100 pt-3">
        <button
          v-for="page in keyPages"
          :key="page.id ?? page.url"
          class="block w-full truncate text-left text-xs text-slate-600 hover:text-blue-600"
          :title="page.title"
          @click="emit('openUrl', page.url)"
        >
          · {{ page.title }}
        </button>
      </div>
    </div>

    <div class="mt-4 flex items-center justify-between text-xs text-slate-400">
      <span>最近活跃 {{ formatDate(bundle.topic.lastActiveAt) }}</span>
      <button class="inline-flex items-center gap-0.5 font-medium text-blue-600 hover:text-blue-700" @click="emit('open', bundle)">
        主题详情 <ChevronRight class="h-3.5 w-3.5" />
      </button>
    </div>
  </article>
</template>
