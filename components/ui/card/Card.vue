<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { cn } from '../../../lib/utils';
import { cardVariants, type CardTone } from './variants';

const props = withDefaults(
  defineProps<{ class?: HTMLAttributes['class']; tone?: CardTone; interactive?: boolean }>(),
  {
    tone: 'plain',
    interactive: false,
  },
);
</script>

<template>
  <div :class="cn(cardVariants({ tone: props.tone, interactive: props.interactive }), props.class)">
    <slot />
  </div>
</template>
