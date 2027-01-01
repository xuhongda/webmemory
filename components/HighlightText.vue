<script setup lang="ts">
import { computed } from 'vue';
import { createHighlightSegments } from '../search/highlight';

const props = defineProps<{ text: string; query?: string }>();
const segments = computed(() => createHighlightSegments(props.text, props.query ?? ''));
</script>

<template>
  <span><template v-for="(segment, index) in segments" :key="index"><mark v-if="segment.highlighted" class="rounded bg-amber-100 px-0.5 text-inherit">{{ segment.text }}</mark><template v-else>{{ segment.text }}</template></template></span>
</template>
