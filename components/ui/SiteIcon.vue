<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Globe } from 'lucide-vue-next';
import { cn } from '../../lib/utils';

const props = withDefaults(
  defineProps<{
    /** 站点完整 URL 或域名，二者给一个即可。 */
    url?: string | null;
    domain?: string | null;
    size?: 'xs' | 'sm' | 'md';
    shape?: 'rounded' | 'circle';
    /** 阅读流中使用：常态降饱和退后，鼠标移到所在行（group）时恢复全彩。 */
    quiet?: boolean;
    class?: string;
  }>(),
  { url: '', domain: '', size: 'sm', shape: 'rounded', quiet: false },
);

const failed = ref(false);

const pageUrl = computed(() => {
  const raw = (props.url || '').trim();
  if (raw) return raw;
  const host = (props.domain || '').trim();
  return host ? `https://${host}` : '';
});

const src = computed(() => {
  if (!pageUrl.value || failed.value) return '';
  try {
    return chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(pageUrl.value)}&size=32`);
  } catch {
    return '';
  }
});

watch(pageUrl, () => {
  failed.value = false;
});

const sizeClass = computed(() =>
  props.size === 'md' ? 'h-[26px] w-[26px]' : props.size === 'xs' ? 'h-4 w-4' : 'h-5 w-5',
);
</script>

<template>
  <span
    :class="
      cn(
        'relative grid shrink-0 place-items-center overflow-hidden bg-[#F2F2F4]',
        sizeClass,
        props.quiet ? 'opacity-75 saturate-[0.8] transition group-hover:opacity-100 group-hover:saturate-100' : '',
        props.shape === 'circle' ? 'rounded-full' : 'rounded-[6px]',
        props.class,
      )
    "
  >
    <img v-if="src" :src="src" alt="" class="h-full w-full object-contain" @error="failed = true" />
    <Globe v-else :class="size === 'md' ? 'h-3.5 w-3.5' : 'h-3 w-3'" class="text-[#B0B0B5]" :stroke-width="1.7" />
  </span>
</template>
