<script setup lang="ts">
import { ExternalLink } from 'lucide-vue-next';
import type { TopicBundle } from '../types';
import { formatDuration } from '../utils/format';
import { formatDateTime } from '../utils/date';
import { t } from '../i18n';
import ShareUrlButton from './ShareUrlButton.vue';
import { Card } from './ui/card';

defineProps<{ bundle: TopicBundle }>();
const emit = defineEmits<{ open: []; openUrl: [url: string] }>();
</script>

<template>
  <Card
    tone="sky"
    interactive
    class="flex flex-col justify-between p-5"
    data-topic-card
  >
    <div>
      <button
        type="button"
        class="block w-full text-left text-[16px] font-semibold leading-[1.45] tracking-[-0.01em] text-[#1D1D1F] transition-colors hover:text-[#2E5FE0]"
        @click="emit('open')"
      >{{ bundle.topic.title }}</button>

      <div class="mt-2 flex flex-wrap items-center gap-x-2.5 text-[12px] text-[#86868B]">
        <span>{{ t('topicCard.uniquePages', { n: bundle.pages.length }) }}</span>
        <template v-if="bundle.topic.totalDwellMs > 0">
          <span>·</span>
          <span>{{ t('topicCard.totalDwell', { time: formatDuration(bundle.topic.totalDwellMs) }) }}</span>
        </template>
        <span>·</span>
        <span>{{ formatDateTime(bundle.topic.lastActiveAt) }}</span>
      </div>

      <div v-if="bundle.topic.goalNote" class="mt-3 text-[13px] leading-[1.7] text-[#6E6E73]">
        {{ t('topicCard.goal', { goal: bundle.topic.goalNote }) }}
      </div>

      <p v-if="bundle.topic.keywords.length" class="mt-3 text-[12px] leading-[1.6] text-[#86868B]">
        {{ bundle.topic.keywords.slice(0, 5).join(' · ') }}
      </p>

      <ul v-if="bundle.pages.length" class="mt-4 space-y-1.5">
        <li v-for="page in bundle.pages.slice(0, 2)" :key="page.id" class="group flex items-center gap-1">
          <button
            class="flex min-w-0 flex-1 items-center justify-between gap-3 text-left text-[13px] text-[#6E6E73] transition-colors hover:text-[#2E5FE0]"
            :title="page.url"
            @click="emit('openUrl', page.url)"
          >
            <span class="truncate">{{ page.title }}</span>
            <ExternalLink class="h-3 w-3 shrink-0 text-[#A1A1A6] group-hover:text-[#2E5FE0]" :stroke-width="1.75" />
          </button>
          <ShareUrlButton
            :url="page.url"
            :title="page.title"
            variant="xs"
            class="h-6 w-6 shrink-0 rounded-md text-[#A1A1A6] transition-colors hover:bg-black/[0.05] hover:text-[#1D1D1F]"
          />
        </li>
      </ul>
    </div>

    <div class="mt-4 flex items-center">
      <button
        type="button"
        class="inline-flex items-center gap-1 text-[12.5px] font-medium text-[#2E5FE0] hover:underline"
        @click="emit('open')"
      >{{ t('topicCard.detail') }}<ExternalLink class="h-3 w-3" /></button>
    </div>
  </Card>
</template>
