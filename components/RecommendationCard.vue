<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Bell, ExternalLink, Star, ThumbsDown, ThumbsUp } from 'lucide-vue-next';
import type { DiscoverDisplayItem } from '../types';
import { t } from '../i18n';
import ShareUrlButton from './ShareUrlButton.vue';

const props = defineProps<{
  item: DiscoverDisplayItem;
  timeLabel: string;
  favoriteBusy: boolean;
}>();

/** 封面来自订阅源条目本身；加载失败就整块撤掉，不留空框。 */
const coverFailed = ref(false);
const cover = computed(() => (coverFailed.value ? '' : props.item.imageUrl ?? ''));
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
    class="group mb-3.5 break-inside-avoid rounded-[18px] bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ring-1 ring-slate-900/[0.04] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_16px_36px_rgba(15,23,42,0.10)] hover:ring-slate-900/[0.07]"
    data-recommendation-card
    :data-source-type="item.sourceType"
    :data-content-category="item.category"
  >
    <div class="flex items-center gap-2">
      <span class="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-[#EEF4FC] text-[10.5px] font-bold uppercase text-[#2F5CB0]">
        {{ (item.sourceDomain || item.sourceTitle || 'W').slice(0, 1) }}
      </span>
      <span class="min-w-0 flex-1 truncate text-[12px] font-medium text-[#475569]">{{ item.sourceTitle || item.sourceDomain }}</span>
      <span class="shrink-0 text-[11px] text-[#A3B1C2]">{{ timeLabel }}</span>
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
      class="article-title mt-2.5 line-clamp-2 block w-full text-left !text-[16px] !font-semibold !leading-[1.45] !tracking-[-0.01em] text-[#0F172A] transition-colors duration-150 hover:text-[#3B6EC9]"
      :title="item.title"
      data-action="title-open"
      @click="emit('open')"
    >{{ item.title }}</button>

    <p v-if="item.summary" class="mt-2 line-clamp-3 text-[13px] leading-[1.7] text-[#64748B]">{{ item.summary }}</p>

    <p class="mt-2.5 line-clamp-2 text-[11.5px] leading-[1.6] text-[#9AA9BC]" data-natural-reason>
      {{ item.reasons[0] ?? t('discover.reasonFallback') }}
    </p>

    <div class="mt-3 flex items-center justify-between gap-1">
      <div class="flex min-w-0 items-center gap-0.5">
        <template v-if="item.original">
          <button
            type="button"
            class="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#B0BECF] transition-colors hover:bg-[#F3F6FB] hover:text-[#475569]"
            :class="item.original.feedback === 'up' ? '!bg-[#EBF3FE] !text-[#2F5CB0]' : ''"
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
            class="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#B0BECF] transition-colors hover:bg-[#F3F6FB] hover:text-[#475569]"
            :class="{ '!bg-[#EBF3FE] !text-[#2F5CB0]': item.original.feedback === 'down' }"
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
          class="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#B0BECF] transition-colors hover:bg-[#F3F6FB] hover:text-[#475569] disabled:opacity-40"
          :class="item.isFavorite ? '!bg-[#FFF6E5] !text-[#D9930D]' : ''"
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
          class="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#B0BECF] transition-colors hover:bg-[#F3F6FB] hover:text-[#475569]"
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
          class="h-7 w-7 shrink-0 rounded-full text-[#B0BECF] transition-colors hover:bg-[#F3F6FB] hover:text-[#475569]"
        />
        <button
          type="button"
          class="inline-flex h-7 w-7 items-center justify-center rounded-full text-[#3B6EC9] transition-colors hover:bg-[#EBF3FE]"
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
