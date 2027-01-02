<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Bell, ExternalLink, Flame, Star, ThumbsDown, ThumbsUp } from 'lucide-vue-next';
import type { DiscoverDisplayItem } from '../types';
import { t } from '../i18n';
import { isTopHotRecommendation } from '../analysis/hotSelection';
import { toneFor } from '../utils/tone';
import ShareUrlButton from './ShareUrlButton.vue';

const props = defineProps<{
  item: DiscoverDisplayItem;
  timeLabel: string;
  favoriteBusy: boolean;
}>();

/** 封面来自订阅源条目本身；加载失败就整块撤掉，不留空框。 */
const coverFailed = ref(false);
const cover = computed(() => (coverFailed.value ? '' : props.item.imageUrl ?? ''));
const isHot = computed(() => isTopHotRecommendation(props.item));
const hotTitle = computed(() =>
  typeof props.item.hotRank === 'number'
    ? t('discover.hotRankTitle', { rank: props.item.hotRank })
    : t('discover.hotBadge'),
);
// 同一条记录被复用渲染时（收藏态切换等）允许新封面重新尝试一次。
watch(
  () => props.item.imageUrl,
  () => {
    coverFailed.value = false;
  },
);

const emit = defineEmits<{
  vote: [value: 'up' | 'down'];
  favorite: [];
  track: [];
  open: [];
}>();
</script>

<template>
  <article
    class="group mb-3.5 break-inside-avoid rounded-[18px] bg-white p-4 shadow-[0_1px_2px_rgba(24,33,48,0.04)] ring-1 ring-slate-900/[0.04] transition-[border-color,background-color,box-shadow] duration-200 hover:bg-[#f8fafd]"
    data-recommendation-card
    :data-source-type="item.sourceType"
    :data-content-category="item.category"
  >
    <div class="flex items-center gap-2">
      <span class="source-avatar flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-[#F2F4F7] text-[10.5px] font-bold uppercase" :data-tone="toneFor(item.sourceDomain || item.sourceTitle || 'W')">
        {{ (item.sourceDomain || item.sourceTitle || 'W').slice(0, 1) }}
      </span>
      <span class="min-w-0 flex-1 truncate text-[12px] font-medium text-[#5B6573]">{{ item.sourceTitle || item.sourceDomain }}</span>
      <span v-if="isHot" class="hot-rank-badge" :title="hotTitle" :aria-label="hotTitle">
        <Flame :stroke-width="2.2" fill="currentColor" aria-hidden="true" />
        {{ t('discover.hotBadge') }}
      </span>
      <span class="shrink-0 text-[11px] text-[#9AA4B4]">{{ timeLabel }}</span>
    </div>

    <img
      v-if="cover"
      :src="cover"
      alt=""
      loading="lazy"
      decoding="async"
      referrerpolicy="no-referrer"
      class="mt-2.5 aspect-[16/9] max-h-[200px] w-full rounded-[12px] bg-slate-100 object-cover"
      data-recommendation-cover
      @error="coverFailed = true"
    />

    <button
      class="article-title mt-2.5 line-clamp-2 block w-full text-left !text-[16px] !font-semibold !leading-[1.45] !tracking-[-0.01em] text-[#0F172A] transition-colors duration-150 hover:text-[#3568D4]"
      :title="item.title"
      data-action="title-open"
      @click="emit('open')"
    >{{ item.title }}</button>

    <p v-if="item.summary" class="mt-2 line-clamp-3 text-[13px] leading-[1.7] text-[#5B6573]">{{ item.summary }}</p>

    <p class="mt-2.5 line-clamp-2 text-[11.5px] leading-[1.6] text-[#9AA9BC]" data-natural-reason>
      {{ item.reasons[0] ?? t('discover.reasonFallback') }}
    </p>

    <div class="mt-3 flex items-center justify-between gap-1">
      <div class="flex min-w-0 items-center gap-0.5">
        <template v-if="item.original">
          <button
            type="button"
            class="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#A8B2C1] transition-colors hover:bg-[#F7F8FA] hover:text-[#5B6573]"
            :class="item.original.feedback === 'up' ? '!bg-[#F2F4F7] !text-[#2856B8]' : ''"
            :title="t('discover.voteUpTitle')"
            :aria-label="t('discover.voteUpAria', { title: item.title })"
            :aria-pressed="item.original.feedback === 'up'"
            data-action="vote-up"
            @click="emit('vote', 'up')"
          >
            <ThumbsUp class="h-4 w-4" :stroke-width="1.75" />
          </button>
          <button
            type="button"
            class="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#A8B2C1] transition-colors hover:bg-[#F7F8FA] hover:text-[#5B6573]"
            :class="{ '!bg-[#F2F4F7] !text-[#2856B8]': item.original.feedback === 'down' }"
            :title="t('discover.voteDownTitle')"
            :aria-label="t('discover.voteDownAria', { title: item.title })"
            :aria-pressed="item.original.feedback === 'down'"
            data-action="vote-down"
            @click="emit('vote', 'down')"
          >
            <ThumbsDown class="h-4 w-4" :stroke-width="1.75" />
          </button>
        </template>
      </div>
      <div class="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          class="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#A8B2C1] transition-colors hover:bg-[#F7F8FA] hover:text-[#5B6573] disabled:opacity-40"
          :class="item.isFavorite ? '!bg-[#F2F4F7] !text-[#B46A18]' : ''"
          :disabled="favoriteBusy"
          :title="item.isFavorite ? t('discover.unfavorite') : t('discover.favorite')"
          :aria-label="item.isFavorite ? t('discover.unfavoriteAria', { title: item.title }) : t('discover.favoriteAria', { title: item.title })"
          :aria-pressed="item.isFavorite"
          :data-favorite="item.isFavorite ? 'true' : 'false'"
          data-action="toggle-favorite"
          @click="emit('favorite')"
        >
          <Star class="h-4 w-4" :stroke-width="1.75" :fill="item.isFavorite ? 'currentColor' : 'none'" />
        </button>
        <button
          type="button"
          class="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#A8B2C1] transition-colors hover:bg-[#F7F8FA] hover:text-[#5B6573]"
          :title="t('discover.trackTitle')"
          :aria-label="t('discover.trackAria', { title: item.title })"
          data-action="follow-recommendation"
          @click="emit('track')"
        >
          <Bell class="h-4 w-4" :stroke-width="1.75" />
        </button>
        <ShareUrlButton
          :url="item.url"
          :title="item.title"
          data-action="share-recommendation"
          class="h-7 w-7 shrink-0 rounded-full text-[#A8B2C1] transition-colors hover:bg-[#F7F8FA] hover:text-[#5B6573]"
        />
        <button
          type="button"
          class="recommendation-open inline-flex h-7 w-7 items-center justify-center rounded-full text-[#98A2B3] transition-colors hover:bg-[#F2F4F7] hover:text-[#3568D4]"
          :title="t('discover.read')"
          :aria-label="t('discover.readAria', { title: item.title })"
          data-action="read-recommendation"
          @click="emit('open')"
        >
          <ExternalLink class="h-4 w-4" :stroke-width="2" />
        </button>
      </div>
    </div>
  </article>
</template>
