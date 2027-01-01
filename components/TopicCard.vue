<script setup lang="ts">
import { computed } from 'vue';
import { ExternalLink } from 'lucide-vue-next';
import type { TopicBundle } from '../types';
import { formatDuration } from '../utils/format';
import { formatDateTime } from '../utils/date';
import { t, type MessageKey } from '../i18n';

const props = defineProps<{ bundle: TopicBundle }>();
const emit = defineEmits<{ open: []; openUrl: [url: string] }>();

const statusKeys: Record<string, MessageKey> = {
  active: 'topicCard.statusActive',
  paused: 'topicCard.statusPaused',
  done: 'topicCard.statusDone',
  archived: 'topicCard.statusArchived',
};
const statusLabel = computed(() => t(statusKeys[props.bundle.topic.status] ?? 'topicCard.statusActive'));
</script>

<template>
  <article class="card flex flex-col justify-between transition-colors duration-120 hover:border-[#D6E0EC]" data-topic-card>
    <div>
      <div class="flex items-start justify-between gap-3">
        <h3 class="article-title">{{ bundle.topic.title }}</h3>
        <span v-if="bundle.topic.status !== 'active'" class="tag-muted shrink-0">{{ statusKeys[bundle.topic.status] ? statusLabel : bundle.topic.status }}</span>
      </div>

      <div class="mt-2 flex flex-wrap items-center gap-x-3 text-[12px] text-[#475569]">
        <span>{{ t('topicCard.uniquePages', { n: bundle.pages.length }) }}</span>
        <span>·</span>
        <span>{{ t('topicCard.totalDwell', { time: formatDuration(bundle.topic.totalDwellMs) }) }}</span>
        <span>·</span>
        <span>{{ formatDateTime(bundle.topic.lastActiveAt) }}</span>
      </div>

      <div v-if="bundle.topic.goalNote" class="mt-3 text-[13px] leading-[1.8] text-[#475569]">
        {{ t('topicCard.goal', { goal: bundle.topic.goalNote }) }}
      </div>

      <p v-if="bundle.topic.keywords.length" class="mt-3 text-[12px] leading-[1.6] text-[#64748B]">
        {{ bundle.topic.keywords.slice(0, 5).join(' · ') }}
      </p>

      <ul v-if="bundle.pages.length" class="mt-4 space-y-1.5 border-t border-[#F3F6FB] pt-3">
        <li v-for="page in bundle.pages.slice(0, 2)" :key="page.id">
          <button
            class="group flex w-full items-center justify-between gap-3 text-left text-[13px] text-[#5E5D56] hover:text-[#3B6EC9]"
            :title="page.url"
            @click="emit('openUrl', page.url)"
          >
            <span class="truncate">{{ page.title }}</span>
            <ExternalLink class="h-3 w-3 shrink-0 text-[#64748B] group-hover:text-[#3B6EC9]" :stroke-width="1.75" />
          </button>
        </li>
      </ul>
    </div>

    <div class="mt-4 flex items-center justify-between border-t border-[#E8EEF5] pt-3.5">
      <button class="btn-soft !h-8 !text-[12px]" @click="emit('open')">{{ t('topicCard.detail') }}<ExternalLink class="h-3 w-3" /></button>
    </div>
  </article>
</template>
