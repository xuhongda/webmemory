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

/** 内容卡片保持低饱和；平台差异由名称和域名承担，不用品牌色抢占阅读注意力。 */
const TINTS: Record<string, { bg: string; fg: string }> = {
  xiaohongshu: { bg: '#F1F4F8', fg: '#5B6573' },
  douyin: { bg: '#F1F4F8', fg: '#5B6573' },
  bilibili: { bg: '#F1F4F8', fg: '#5B6573' },
  zhihu: { bg: '#F1F4F8', fg: '#5B6573' },
  weibo: { bg: '#F1F4F8', fg: '#5B6573' },
};
const tint = TINTS[props.platform.id] ?? { bg: '#F1F4F8', fg: '#5B6573' };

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
    class="mb-3.5 break-inside-avoid rounded-[18px] bg-[#F8FAFC] p-4 ring-1 ring-[#E6EAF1]/80"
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
        <p class="truncate text-[13.5px] font-semibold text-[#202733]">{{ platformName }}</p>
        <p class="truncate text-[10.5px] text-[#8A94A6]">{{ platform.domain }} · {{ t('explore.visits', { n: platform.visitCount }) }}</p>
      </div>
    </div>

    <p class="mt-2.5 text-[11.5px] leading-[1.6] text-[#7C8798]">{{ t('explore.inlineHint', { platform: platformName }) }}</p>

    <div v-if="platform.keywords.length" class="mt-2.5 flex flex-wrap gap-1.5">
      <button
        v-for="keyword in platform.keywords"
        :key="keyword.query"
        type="button"
        class="inline-flex max-w-full items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11.5px] text-[#5B6573] ring-1 ring-[#E6EAF1] transition-colors hover:bg-[#F2F4F7] hover:text-[#2856B8]"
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
      class="mt-2.5 inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11.5px] text-[#5B6573] ring-1 ring-[#E6EAF1] transition-colors hover:bg-[#F2F4F7] hover:text-[#2856B8]"
      data-action="open-platform-home"
      @click="emit('home')"
    >
      {{ t('explore.openFallback', { platform: platformName }) }}
      <ExternalLink class="h-3 w-3 shrink-0" :stroke-width="1.75" />
    </button>

    <div v-if="showPublicSearch" class="mt-3">
      <button
        type="button"
        class="inline-flex items-center gap-1 text-[10.5px] text-[#9AA4B4] transition-colors hover:text-[#2856B8] disabled:opacity-60"
        :disabled="busy"
        :aria-label="t('explore.searchAria', { platform: platformName })"
        data-action="platform-public-search"
        @click="emit('publicSearch')"
      >
        <Search class="h-3 w-3" :stroke-width="1.75" />
        {{ busy ? t('explore.searching') : t('explore.publicSearchHint', { engine: engineLabel }) }}
      </button>
    </div>

    <p v-if="message" class="mt-2 text-[10.5px] leading-[1.6] text-[#8A94A6]" data-platform-search-message>
      {{ message }}
    </p>
  </article>
</template>
