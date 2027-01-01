<script setup lang="ts">
import { computed } from 'vue';
import { ExternalLink, Search } from 'lucide-vue-next';
import type { PlatformExploration, PlatformExplorationKeyword } from '../types';
import { t, type MessageKey } from '../i18n';

const props = defineProps<{
  platform: PlatformExploration;
  engineLabel: string;
  busy: boolean;
  message?: string;
}>();

const emit = defineEmits<{
  keyword: [keyword: PlatformExplorationKeyword];
  home: [];
  publicSearch: [];
}>();

const platformName = t(`explore.platform.${props.platform.id}` as MessageKey);

/** 品牌色只用来区分这几个站，避免所有卡片都长成一个灰色圈。 */
const TINTS: Record<string, { bg: string; fg: string }> = {
  xiaohongshu: { bg: '#FFECF0', fg: '#E2223B' },
  douyin: { bg: '#ECECEF', fg: '#161823' },
  bilibili: { bg: '#E6F6FB', fg: '#0091C2' },
  zhihu: { bg: '#E8F1FF', fg: '#0B6FD1' },
  weibo: { bg: '#FDECEE', fg: '#D2303B' },
};
const tint = TINTS[props.platform.id] ?? { bg: '#EEF3F8', fg: '#475569' };

/**
 * 抖音、小红书这类站，搜索引擎基本不收录：`site:douyin.com` 之类的公开搜索点开是空白或无关结果，
 * 与其给一个注定落空的按钮，不如只留站内搜索。
 */
const PUBLIC_SEARCH_DEAD_ZONE = new Set(['douyin', 'xiaohongshu']);
const showPublicSearch = computed(
  () => props.platform.keywords.length > 0 && !PUBLIC_SEARCH_DEAD_ZONE.has(props.platform.id),
);
</script>

<template>
  <article
    class="mb-3.5 break-inside-avoid rounded-[18px] bg-[#F6F9FC] p-4 ring-1 ring-[#E4ECF7]/80"
    :data-platform-card="platform.id"
  >
    <div class="flex items-center gap-2.5">
      <span
        class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[12.5px] font-semibold shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
        :style="{ backgroundColor: tint.bg, color: tint.fg }"
      >
        {{ platformName.slice(0, 1) }}
      </span>
      <div class="min-w-0 flex-1">
        <p class="truncate text-[13.5px] font-semibold text-[#1E293B]">{{ platformName }}</p>
        <p class="truncate text-[10.5px] text-[#94A3B8]">{{ platform.domain }} · {{ t('explore.visits', { n: platform.visitCount }) }}</p>
      </div>
    </div>

    <p class="mt-2.5 text-[11.5px] leading-[1.6] text-[#8296AD]">{{ t('explore.inlineHint', { platform: platformName }) }}</p>

    <div v-if="platform.keywords.length" class="mt-2.5 flex flex-wrap gap-1.5">
      <button
        v-for="keyword in platform.keywords"
        :key="keyword.query"
        type="button"
        class="inline-flex max-w-full items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11.5px] text-[#475569] ring-1 ring-[#E4ECF7] transition-colors hover:bg-[#EBF3FE] hover:text-[#2F5CB0]"
        :aria-label="t('explore.openAria', { platform: platformName, query: keyword.query })"
        data-action="open-platform-search"
        @click="emit('keyword', keyword)"
      >
        <span class="truncate">{{ keyword.query }}</span>
        <ExternalLink class="h-3 w-3 shrink-0" :stroke-width="1.75" />
      </button>
    </div>
    <button
      v-else
      type="button"
      class="mt-2.5 inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11.5px] text-[#475569] ring-1 ring-[#E4ECF7] transition-colors hover:bg-[#EBF3FE] hover:text-[#2F5CB0]"
      data-action="open-platform-home"
      @click="emit('home')"
    >
      {{ t('explore.openFallback', { platform: platformName }) }}
      <ExternalLink class="h-3 w-3 shrink-0" :stroke-width="1.75" />
    </button>

    <div v-if="showPublicSearch" class="mt-3">
      <button
        type="button"
        class="inline-flex items-center gap-1 text-[10.5px] text-[#A3B1C2] transition-colors hover:text-[#2F5CB0] disabled:opacity-60"
        :disabled="busy"
        :aria-label="t('explore.searchAria', { platform: platformName })"
        data-action="platform-public-search"
        @click="emit('publicSearch')"
      >
        <Search class="h-3 w-3" :stroke-width="1.75" />
        {{ busy ? t('explore.searching') : t('explore.publicSearchHint', { engine: engineLabel }) }}
      </button>
    </div>

    <p v-if="message" class="mt-2 text-[10.5px] leading-[1.6] text-[#94A3B8]" data-platform-search-message>
      {{ message }}
    </p>
  </article>
</template>
