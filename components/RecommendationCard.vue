<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Bell, ExternalLink, Star, ThumbsDown, ThumbsUp } from 'lucide-vue-next';
import type { DiscoverDisplayItem } from '../types';
import { t } from '../i18n';
import { formatHotRank, isHotRecommendation } from '../analysis/hotSelection';
import { Card } from './ui/card';
import ShareUrlButton from './ShareUrlButton.vue';
import SiteIcon from './ui/SiteIcon.vue';

const props = withDefaults(
  defineProps<{
    item: DiscoverDisplayItem;
    timeLabel: string;
    favoriteBusy: boolean;
    /** 首屏热度焦点（一张，通栏展示）；普通热榜卡仍只比普通卡多一层暖色纸面与名次。 */
    featured?: boolean;
  }>(),
  { featured: false },
);

/** 封面来自订阅源或榜单条目本身；加载失败就整块撤掉，不留空框。 */
const coverFailed = ref(false);
const cover = computed(() => (coverFailed.value ? '' : props.item.imageUrl ?? ''));
const isHot = computed(() => isHotRecommendation(props.item));
const isFeatured = computed(() => props.featured && isHot.value);
const rankLabel = computed(() => formatHotRank(props.item.hotRank));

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
  <!--
    热榜卡与普通推荐卡都走 Card 光面变体，不靠描边、彩条或冷灰 hover（设计原则 1.1 / 1.3）：
    1. 热榜卡用 warm 柔暖光晕，普通卡用 plain 纯白，正文落在白底上；
    2. 名次与来源承担识别；推荐理由只保留在首屏焦点卡，其余卡操作按钮默认隐藏、悬停浮现。
  -->
  <Card
    :tone="isHot ? 'warm' : 'plain'"
    interactive
    class="group mb-3.5 break-inside-avoid p-4"
    :class="isFeatured ? '[column-span:all] p-5 md:p-6' : ''"
    data-recommendation-card
    :data-source-type="item.sourceType"
    :data-content-category="item.category"
    :data-featured-hot="isFeatured ? 'true' : undefined"
  >
    <div class="flex items-center gap-2">
      <SiteIcon size="xs" quiet shape="circle" :url="item.url" :domain="item.sourceDomain" />
      <span
        class="min-w-0 flex-1 truncate"
        :class="isHot ? 'text-[12px] font-semibold text-[#1D1D1F]' : 'text-[12px] font-medium text-[#6E6E73]'"
      >{{ item.sourceTitle || item.sourceDomain }}</span>
      <span
        v-if="isHot"
        class="shrink-0 font-semibold text-[#A65E1A]"
        :class="isFeatured ? 'text-[12px]' : 'text-[11.5px]'"
        :aria-label="rankLabel ? t('discover.hotRankTitle', { rank: rankLabel.slice(1) }) : t('discover.hotBadge')"
      >{{ rankLabel ? `${t('discover.hotBadge')} ${rankLabel}` : t('discover.hotBadge') }}</span>
      <span class="shrink-0 text-[11px] text-[#86868B]">{{ timeLabel }}</span>
    </div>

    <p v-if="isFeatured" class="mt-2 text-[12.5px] font-semibold tracking-[0.02em] text-[#A65E1A]">
      {{ t('discover.hotLead') }}
    </p>

    <img
      v-if="!isFeatured && cover"
      :src="cover"
      alt=""
      loading="lazy"
      decoding="async"
      referrerpolicy="no-referrer"
      class="mt-2.5 aspect-[16/9] max-h-[200px] w-full rounded-[12px] bg-slate-100 object-cover"
      data-recommendation-cover
      @error="coverFailed = true"
    />

    <div :class="isFeatured ? 'mt-1.5 flex flex-col gap-5 md:flex-row md:items-start' : ''">
      <div :class="isFeatured ? 'min-w-0 flex-1' : ''">
        <button
          class="line-clamp-2 block w-full text-left transition-colors duration-150 hover:text-[#2E5FE0]"
          :class="isFeatured
            ? 'text-balance text-[20px] font-semibold leading-[1.4] tracking-[-0.015em] text-[#1D1D1F]'
            : 'mt-2.5 text-[16px] font-semibold leading-[1.5] tracking-[-0.01em] text-[#1D1D1F]'"
          :title="item.url"
          data-action="title-open"
          @click="emit('open')"
        >{{ item.title }}</button>

        <p
          v-if="item.summary"
          class="mt-2 line-clamp-3 text-[#6E6E73]"
          :class="isFeatured ? 'text-[13.5px] leading-[1.7]' : 'text-[13px] leading-[1.65]'"
        >{{ item.summary }}</p>
        <p
          class="line-clamp-1 text-[12px] leading-[1.6] text-[#86868B]"
          :class="isFeatured ? 'mt-3' : 'mt-2.5'"
          :title="item.reasons[0] ?? t('discover.reasonFallback')"
          data-natural-reason
        >{{ item.reasons[0] ?? t('discover.reasonFallback') }}</p>
      </div>

      <img
        v-if="isFeatured && cover"
        :src="cover"
        alt=""
        loading="lazy"
        decoding="async"
        referrerpolicy="no-referrer"
        class="aspect-[16/10] w-full shrink-0 rounded-[12px] bg-slate-100 object-cover md:w-[340px]"
        data-recommendation-cover
        @error="coverFailed = true"
      />
    </div>

    <div class="recommendation-actions mt-2 flex items-center justify-between gap-1">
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
          class="recommendation-open inline-flex h-7 w-7 items-center justify-center rounded-full text-[#A1A1A6] transition-colors hover:bg-[#F2F2F4] hover:text-[#2E5FE0]"
          :title="t('discover.read')"
          :aria-label="t('discover.readAria', { title: item.title })"
          data-action="read-recommendation"
          @click="emit('open')"
        >
          <ExternalLink class="h-4 w-4" :stroke-width="2" />
        </button>
      </div>
    </div>
  </Card>
</template>
