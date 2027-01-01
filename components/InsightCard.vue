<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { Play, HelpCircle, Sparkles, Layers, ThumbsUp, EyeOff, ExternalLink, Check } from 'lucide-vue-next';
import type { InsightCard, InsightCardType } from '../types';
import { insightService } from '../services/insightService';
import { openOriginalUrl, pushToast } from '../app/state';

const props = defineProps<{ card: InsightCard }>();
const emit = defineEmits<{ action: [card: InsightCard]; changed: [] }>();

const meta: Record<InsightCardType, { label: string; badgeClass: string; icon: typeof Play }> = {
  resume: { label: '继续上次', badgeClass: 'bg-blue-50 text-blue-700', icon: Play },
  unresolved: { label: '未解决意图', badgeClass: 'bg-amber-50 text-amber-700', icon: HelpCircle },
  review: { label: '遗忘拾遗', badgeClass: 'bg-violet-50 text-violet-700', icon: Sparkles },
  noise: { label: '重合收敛', badgeClass: 'bg-emerald-50 text-emerald-700', icon: Layers },
};

const cardMeta = computed(() => meta[props.card.type]);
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
    pushToast('success', '已记录正向反馈，同类高价值页面将在推荐中优先出现。');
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
      pushToast('info', '已减少该主题在推荐中的出现（不影响主题列表，可在主题区右上角恢复）。');
    } else {
      for (const item of props.card.urls) await insightService.setUrlFeedback(item.url, 'down');
      pushToast('info', '已减少推荐这些页面。');
    }
    emit('changed');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <article class="card flex flex-col justify-between p-5 transition hover:border-slate-300" :data-insight-type="card.type">
    <div>
      <div class="flex items-center justify-between gap-2">
        <span class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium" :class="cardMeta.badgeClass">
          <component :is="cardMeta.icon" class="h-3.5 w-3.5" />
          {{ cardMeta.label }}
        </span>
        <div v-if="card.urls.length" class="flex items-center gap-1">
          <button
            class="rounded-lg p-1.5 transition hover:bg-emerald-50 hover:text-emerald-600"
            :class="liked ? 'bg-emerald-50 text-emerald-600' : 'text-slate-400'"
            title="推荐有用"
            aria-label="推荐有用"
            :aria-pressed="liked"
            :disabled="busy"
            @click="markHelpful"
          >
            <ThumbsUp class="h-4 w-4" />
          </button>
          <button
            class="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            title="减少此类推荐"
            aria-label="减少此类推荐"
            :disabled="busy"
            @click="reduceRecommendation"
          >
            <EyeOff class="h-4 w-4" />
          </button>
        </div>
      </div>

      <h3 class="mt-3 text-base font-semibold leading-snug text-slate-900">{{ card.title }}</h3>
      <p class="mt-2 text-sm leading-relaxed text-slate-600">{{ card.description }}</p>

      <div v-if="card.urls.length" class="mt-3 space-y-1.5">
        <button
          v-for="item in card.urls"
          :key="item.url"
          class="group flex w-full items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-left transition hover:bg-blue-50/70"
          :title="item.url"
          @click="openOriginalUrl(item.url)"
        >
          <div class="min-w-0">
            <div class="truncate text-xs font-medium text-slate-700 group-hover:text-blue-700">{{ item.title }}</div>
            <div class="mt-0.5 text-[11px] text-slate-400">{{ item.domain }}</div>
          </div>
          <ExternalLink class="h-3.5 w-3.5 shrink-0 text-slate-300 group-hover:text-blue-500" />
        </button>
      </div>

      <div class="mt-3 rounded-xl bg-slate-50/80 px-3 py-2.5 text-xs leading-relaxed text-slate-500">
        {{ card.reason }}
      </div>
    </div>

    <div class="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
      <button class="btn-primary !px-3 !py-1.5 !text-xs" @click="handlePrimary">
        <Check v-if="card.type === 'noise'" class="h-3.5 w-3.5" />
        {{ card.actionLabel }}
      </button>
      <span class="text-[11px] text-slate-400">可解释评分 {{ card.score }}</span>
    </div>
  </article>
</template>
