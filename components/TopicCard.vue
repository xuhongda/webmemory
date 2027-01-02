<script setup lang="ts">
import { ExternalLink } from 'lucide-vue-next';
import type { TopicBundle } from '../types';
import { formatDuration } from '../utils/format';
import { formatDateTime } from '../utils/date';
import { t } from '../i18n';
import ShareUrlButton from './ShareUrlButton.vue';

const props = defineProps<{ bundle: TopicBundle }>();
const emit = defineEmits<{ open: []; openUrl: [url: string] }>();
</script>

<template>
  <article class="card flex flex-col justify-between transition-colors duration-120 hover:border-[#D5DCE7]" data-topic-card>
    <div>
      <h3 class="article-title">{{ bundle.topic.title }}</h3>

      <div class="mt-2 flex flex-wrap items-center gap-x-3 text-[12px] text-[#5B6573]">
        <span>{{ t('topicCard.uniquePages', { n: bundle.pages.length }) }}</span>
        <template v-if="bundle.topic.totalDwellMs > 0">
          <span>·</span>
          <span>{{ t('topicCard.totalDwell', { time: formatDuration(bundle.topic.totalDwellMs) }) }}</span>
        </template>
        <span>·</span>
        <span>{{ formatDateTime(bundle.topic.lastActiveAt) }}</span>
      </div>

      <div v-if="bundle.topic.goalNote" class="mt-3 text-[13px] leading-[1.8] text-[#5B6573]">
        {{ t('topicCard.goal', { goal: bundle.topic.goalNote }) }}
      </div>

      <p v-if="bundle.topic.keywords.length" class="mt-3 text-[12px] leading-[1.6] text-[#5B6573]">
        {{ bundle.topic.keywords.slice(0, 5).join(' · ') }}
      </p>

      <ul v-if="bundle.pages.length" class="mt-4 space-y-1.5 border-t border-[#F7F8FA] pt-3">
        <li v-for="page in bundle.pages.slice(0, 2)" :key="page.id" class="flex items-center gap-1">
          <button
            class="group flex min-w-0 flex-1 items-center justify-between gap-3 text-left text-[13px] text-[#59616D] hover:text-[#3568D4]"
            :title="page.url"
            @click="emit('openUrl', page.url)"
          >
            <span class="truncate">{{ page.title }}</span>
            <ExternalLink class="h-3 w-3 shrink-0 text-[#5B6573] group-hover:text-[#3568D4]" :stroke-width="1.75" />
          </button>
          <ShareUrlButton
            :url="page.url"
            :title="page.title"
            variant="xs"
            class="h-6 w-6 shrink-0 rounded-md text-[#8A94A6] transition-colors hover:bg-[#F1F5F9] hover:text-[#5B6573]"
          />
        </li>
      </ul>
    </div>

    <div class="mt-4 flex items-center justify-between border-t border-[#E6EAF1] pt-3.5">
      <button class="btn-soft !h-8 !text-[12px]" @click="emit('open')">{{ t('topicCard.detail') }}<ExternalLink class="h-3 w-3" /></button>
    </div>
  </article>
</template>
