<script setup lang="ts">
import type { HTMLAttributes } from 'vue';
import { cn } from '../../../lib/utils';

const props = defineProps<{ class?: HTMLAttributes['class'] }>();
</script>

<template>
  <p :class="cn('text-[12.5px] leading-[1.6] text-[#8E8E93]', props.class)">
    <slot />
  </p>
</template>
