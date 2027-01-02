<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { ThumbsUp, EyeOff, ArrowUpRight } from 'lucide-vue-next';
import type { InsightCard, InsightCardType } from '../types';
import { insightService } from '../services/insightService';
import { openOriginalUrl, pushToast } from '../app/state';
import { t, type MessageKey } from '../i18n';
import ShareUrlButton from './ShareUrlButton.vue';

const props = defineProps<{ card: InsightCard }>();
const emit = defineEmits<{ action: [card: InsightCard]; changed: [] }>();

const labelKeys: Record<InsightCardType, MessageKey> = {
  resume: 'insightCard.resume',
  unresolved: 'insightCard.unresolved',
  review: 'insightCard.review',
  noise: 'insightCard.noise',
};
const label = computed(() => t(labelKeys[props.card.type]));
const busy = ref(false);
const liked = ref(false);

async function refreshLiked() {
  const url = props.card.urls[0]?.url;
  try {
    liked.value = url ? (await insightService.getUrlFeedback(url)) === 'up' : false;
  } catch {
    liked.value = false;
  }
}

onMounted(() => void refreshLiked());
watch(() => props.card.id, () => void refreshLiked());

function handlePrimary() {
  if (props.card.type === 'noise' || props.card.urls.length === 0) {
    emit('action', props.card);
    return;
  }
  openOriginalUrl(props.card.urls[0]!.url);
}

async function markHelpful() {
  if (busy.value || props.card.urls.length === 0) return;
  busy.value = true;
  try {
    for (const item of props.card.urls) await insightService.setUrlFeedback(item.url, 'up');
    liked.value = true;
    pushToast('success', t('insightCard.toastHelpful'));
    emit('changed');
  } finally {
    busy.value = false;
  }
}

async function reduceRecommendation() {
  if (busy.value) return;
  busy.value = true;
  try {
    if (props.card.topicKey) {
      await insightService.dismissTopic(props.card.topicKey);
      pushToast('info', t('insightCard.toastReduceTopic'));
    } else {
      for (const item of props.card.urls) await insightService.setUrlFeedback(item.url, 'down');
      pushToast('info', t('insightCard.toastReduceUrls'));
    }
    emit('changed');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <article class="card flex flex-col justify-between transition-colors duration-150 hover:border-[#D5DCE7]" :data-insight-type="card.type">
    <div>
      <div class="flex items-center justify-between gap-2">
        <span class="tag-muted">{{ label }}</span>
        <div v-if="card.urls.length" class="insight-actions">
          <button
            class="insight-action"
            :class="{ 'is-active': liked }"
            :title="t('insightCard.helpful')"
            :aria-label="t('insightCard.helpful')"
            :aria-pressed="liked"
            :disabled="busy"
            @click="markHelpful"
          >
            <ThumbsUp class="h-3.5 w-3.5" :stroke-width="1.75" />
          </button>
          <button
            class="insight-action"
            :title="t('insightCard.reduce')"
            :aria-label="t('insightCard.reduce')"
            :disabled="busy"
            @click="reduceRecommendation"
          >
            <EyeOff class="h-3.5 w-3.5" :stroke-width="1.75" />
          </button>
        </div>
      </div>

      <button type="button" class="insight-title article-title mt-3" @click="handlePrimary">
        {{ card.title }}
      </button>
      <p class="mt-2 text-[14px] leading-[1.8] text-[#5B6573]">{{ card.description }}</p>

      <ul v-if="card.urls.length" class="mt-3 space-y-1.5">
        <li v-for="item in card.urls.slice(0, 2)" :key="item.url" class="flex items-center gap-1">
          <button
            class="group flex min-w-0 flex-1 items-center justify-between gap-3 text-left text-[13px] text-[#202733] transition-colors hover:text-[#3568D4]"
            :title="item.url"
            @click="openOriginalUrl(item.url)"
          >
            <span class="truncate">{{ item.title }}</span>
            <ArrowUpRight class="h-3.5 w-3.5 shrink-0 text-[#5B6573] group-hover:text-[#3568D4]" :stroke-width="1.75" />
          </button>
          <ShareUrlButton
            :url="item.url"
            :title="item.title"
            variant="xs"
            class="h-6 w-6 shrink-0 rounded-md text-[#8A94A6] transition-colors hover:bg-[#F1F5F9] hover:text-[#5B6573]"
          />
        </li>
      </ul>

      <p class="mt-3 text-[12px] leading-[1.6] text-[#8A94A6]">{{ card.reason.replace(/^推荐依据：/, '') }}</p>
    </div>
  </article>
</template>
