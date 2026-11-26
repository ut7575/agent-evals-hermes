<script setup lang="ts">
import { computed } from 'vue';
import { VERDICT_LABEL } from '../format';

const props = defineProps<{ verdict: string; large?: boolean }>();
const cls = computed(() => ({ better: 'good', worse: 'bad', no_detectable_difference: '', insufficient_data: 'warn' })[props.verdict] ?? '');
const icon = computed(() => ({ better: '▲', worse: '▼', no_detectable_difference: '≈', insufficient_data: '?' })[props.verdict] ?? '');
</script>

<template>
  <span class="pill" :class="[cls, { large }]"><span aria-hidden="true">{{ icon }}</span>{{ VERDICT_LABEL[verdict] ?? verdict }}</span>
</template>

<style scoped>
.large { font-size: 14px; padding: 4px 12px; }
</style>
