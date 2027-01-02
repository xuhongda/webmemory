<script setup lang="ts">
import { computed } from 'vue';
import { ExternalLink, Search } from 'lucide-vue-next';
import type { PlatformExploration, PlatformExplorationKeyword } from '../types';
import { t, type MessageKey } from '../i18n';
import SiteIcon from './ui/SiteIcon.vue';
import { Card } from './ui/card';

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
  <Card
    tone="plain"
    interactive
    class="mb-3.5 break-inside-avoid p-4"
    :data-platform-card="platform.id"
  >
    <div class="flex items-center gap-2.5">
      <SiteIcon :domain="platform.domain" size="md" quiet shape="circle" />
      <div class="min-w-0 flex-1">
        <p class="truncate text-[13.5px] font-semibold text-[#1D1D1F]">{{ platformName }}</p>
        <p class="truncate text-[11px] text-[#86868B]">{{ platform.domain }} · {{ t('explore.visits', { n: platform.visitCount }) }}</p>
      </div>
    </div>

    <p class="mt-2.5 text-[11.5px] leading-[1.6] text-[#7C8798]">{{ t('explore.inlineHint', { platform: platformName }) }}</p>

    <div v-if="platform.keywords.length" class="mt-2.5 flex flex-wrap gap-1.5">
      <button
        v-for="keyword in platform.keywords"
        :key="keyword.query"
        type="button"
        class="inline-flex max-w-full items-center gap-1 rounded-full bg-black/[0.04] px-2.5 py-1 text-[11.5px] text-[#6E6E73] transition-colors hover:bg-black/[0.07] hover:text-[#1D1D1F]"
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
      class="mt-2.5 inline-flex items-center gap-1 rounded-full bg-black/[0.04] px-2.5 py-1 text-[11.5px] text-[#6E6E73] transition-colors hover:bg-black/[0.07] hover:text-[#1D1D1F]"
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

    <p v-if="message" class="mt-2 text-[11px] leading-[1.6] text-[#86868B]" data-platform-search-message>
      {{ message }}
    </p>
  </Card>
</template>
