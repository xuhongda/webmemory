<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { ThumbsUp, EyeOff, ExternalLink, ArrowUpRight } from 'lucide-vue-next';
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
  <article class="card flex flex-col justify-between transition-colors duration-150 hover:border-[#CFE0F8]" :data-insight-type="card.type">
    <div>
      <div class="flex items-center justify-between gap-2">
        <span class="tag-muted">{{ label }}</span>
        <div v-if="card.urls.length" class="flex items-center gap-1.5">
          <button
            class="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[12px] transition-colors"
            :class="liked ? 'border-[#BFD2EB] bg-[#EBF3FE] text-[#2F5CB0]' : 'border-[#E8EEF5] text-[#475569] hover:border-[#D6E0EC] hover:bg-[#F3F6FB]'"
            :title="t('insightCard.helpful')"
            :aria-label="t('insightCard.helpful')"
            :aria-pressed="liked"
            :disabled="busy"
            @click="markHelpful"
          >
            <ThumbsUp class="h-3 w-3" :stroke-width="1.75" />{{ t('insightCard.helpfulShort') }}
          </button>
          <button
            class="btn-icon !h-7 !w-7"
            :title="t('insightCard.reduce')"
            :aria-label="t('insightCard.reduce')"
            :disabled="busy"
            @click="reduceRecommendation"
          >
            <EyeOff class="h-3.5 w-3.5" :stroke-width="1.75" />
          </button>
        </div>
      </div>

      <h3 class="article-title mt-3">{{ card.title }}</h3>
      <p class="mt-2 text-[14px] leading-[1.8] text-[#475569]">{{ card.description }}</p>

      <ul v-if="card.urls.length" class="mt-3 space-y-1.5">
        <li v-for="item in card.urls.slice(0, 2)" :key="item.url" class="flex items-center gap-1">
          <button
            class="group flex min-w-0 flex-1 items-center justify-between gap-3 text-left text-[13px] text-[#1E293B] transition-colors hover:text-[#3B6EC9]"
            :title="item.url"
            @click="openOriginalUrl(item.url)"
          >
            <span class="truncate">{{ item.title }}</span>
            <ArrowUpRight class="h-3.5 w-3.5 shrink-0 text-[#64748B] group-hover:text-[#3B6EC9]" :stroke-width="1.75" />
          </button>
          <ShareUrlButton
            :url="item.url"
            :title="item.title"
            variant="xs"
            class="h-6 w-6 shrink-0 rounded-md text-[#94A3B8] transition-colors hover:bg-[#F1F5F9] hover:text-[#475569]"
          />
        </li>
      </ul>

      <p class="mt-3 text-[12px] leading-[1.6] text-[#64748B]">{{ card.reason.replace(/^推荐依据：/, '') }}</p>
    </div>

    <div class="mt-4 flex items-center justify-end border-t border-[#EEF3F8] pt-3.5">
      <button class="btn-soft !h-8 !text-[12px]" @click="handlePrimary">
        {{ card.type === 'noise' ? card.actionLabel : t('insightCard.open') }} <ExternalLink class="h-3 w-3" :stroke-width="1.75" />
      </button>
    </div>
  </article>
</template>
