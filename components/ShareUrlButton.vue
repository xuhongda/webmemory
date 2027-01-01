<script setup lang="ts">
import { computed, ref } from 'vue';
import { QrCode } from 'lucide-vue-next';
import { t } from '../i18n';
import ShareQrModal from './ShareQrModal.vue';

defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    url: string;
    title?: string;
    domain?: string;
    /** 图标尺寸，跟随所在列表的行高：紧凑列表用 xs，普通卡片用 sm，宽松行用 md。 */
    variant?: 'xs' | 'sm' | 'md';
    /** 有空间时显示「分享到手机」文字，按钮不再是纯图标。 */
    label?: boolean;
  }>(),
  { title: '', domain: '', variant: 'md', label: false },
);

const open = ref(false);

const iconClass = computed(() => {
  if (props.variant === 'xs') return 'h-3 w-3';
  if (props.variant === 'sm') return 'h-3.5 w-3.5';
  return 'h-4 w-4';
});

const ariaLabel = computed(() => (props.title ? `${t('shareQr.buttonAria')} ${props.title}` : t('shareQr.buttonAria')));
</script>

<template>
  <button
    v-bind="$attrs"
    type="button"
    class="inline-flex items-center justify-center gap-1.5"
    :title="t('shareQr.buttonTitle')"
    :aria-label="ariaLabel"
    @click.stop="open = true"
  >
    <QrCode :class="iconClass" :stroke-width="1.75" />
    <span v-if="label">{{ t('shareQr.buttonAria') }}</span>
  </button>

  <ShareQrModal v-if="open" :url="url" :title="title" :domain="domain" @close="open = false" />
</template>
