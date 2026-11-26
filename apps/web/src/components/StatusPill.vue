<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{ status: string; errorKind?: string | null }>();
const MAP: Record<string, { cls: string; icon: string; label: string }> = {
  passed: { cls: 'good', icon: '✓', label: 'Passed' },
  failed: { cls: 'bad', icon: '✕', label: 'Failed' },
  error: { cls: 'warn', icon: '!', label: 'Infra error' },
  running: { cls: 'info', icon: '◌', label: 'Running' },
  queued: { cls: '', icon: '…', label: 'Queued' },
  cancelled: { cls: '', icon: '–', label: 'Cancelled' },
  completed: { cls: 'good', icon: '✓', label: 'Completed' },
};
const v = computed(() => MAP[props.status] ?? { cls: '', icon: '', label: props.status });
</script>

<template>
  <span class="pill" :class="v.cls">
    <span aria-hidden="true">{{ v.icon }}</span>{{ v.label }}<template v-if="errorKind === 'timeout'"> · timeout</template>
  </span>
</template>
