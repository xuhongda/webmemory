<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { cn } from '../../../lib/utils';

const props = defineProps<{ class?: HTMLAttributes['class'] }>();
</script>

<template>
  <h3 :class="cn('text-[17px] font-semibold leading-[1.4] tracking-[-0.015em] text-[#1D1D1F]', props.class)">
    <slot />
  </h3>
</template>
