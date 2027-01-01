<script setup lang="ts">
defineProps<{
  percent: number;
  message: string;
  visible?: boolean;
}>();
</script>

<template>
  <div v-if="visible !== false" class="space-y-2">
    <div class="flex items-center justify-between text-xs">
      <span class="text-slate-600">{{ message }}</span>
      <span class="font-semibold text-blue-600">{{ Math.round(percent) }}%</span>
    </div>
    <div class="h-2 overflow-hidden rounded-full bg-slate-100">
      <div class="h-full rounded-full bg-blue-600 transition-all duration-300" :style="{ width: `${Math.max(0, Math.min(100, percent))}%` }" />
    </div>
  </div>
</template>
