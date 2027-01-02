<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import type { InsightCard, InsightCardType } from '../types';
import { insightService } from '../services/insightService';
import { openOriginalUrl, pushToast } from '../app/state';
import { t, type MessageKey } from '../i18n';
import { Card } from './ui/card';
import { Button } from './ui/button';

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
  <Card tone="warm" class="group/card px-5 py-4" :data-insight-type="card.type">
    <div class="flex items-center justify-between gap-2">
      <span class="text-[11.5px] font-medium text-[#86868B]">{{ label }}</span>
      <div
        v-if="card.urls.length"
        class="flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover/card:opacity-100 group-focus-within/card:opacity-100"
      >
        <Button
          variant="ghost"
          size="bare"
          :disabled="busy"
          :aria-pressed="liked"
          :class="liked ? 'text-[#1D1D1F]' : undefined"
          @click="markHelpful"
        >
          {{ t('insightCard.helpfulShort') }}
        </Button>
        <Button variant="ghost" size="bare" :disabled="busy" @click="reduceRecommendation">
          {{ t('insightCard.reduce') }}
        </Button>
      </div>
    </div>

    <button
      type="button"
      class="mt-2 block text-left text-[15px] font-semibold leading-[1.5] tracking-[-0.01em] text-[#1D1D1F] transition-colors hover:text-[#2E5FE0]"
      @click="handlePrimary"
    >
      {{ card.title }}
    </button>

    <p class="mt-1.5 text-[13px] leading-[1.7] text-[#6E6E73]">{{ card.description }}</p>

    <ul v-if="card.urls.length" class="mt-2.5 space-y-1">
      <li v-for="item in card.urls.slice(0, 2)" :key="item.url" class="min-w-0">
        <button
          type="button"
          class="block w-full truncate text-left text-[13px] text-[#1D1D1F] transition-colors hover:text-[#2E5FE0]"
          :title="item.url"
          @click="openOriginalUrl(item.url)"
        >
          {{ item.title }}
        </button>
      </li>
    </ul>

    <p class="mt-2.5 text-[11.5px] leading-[1.6] text-[#A1A1A6]">{{ card.reason.replace(/^推荐依据：/, '') }}</p>
  </Card>
</template>
