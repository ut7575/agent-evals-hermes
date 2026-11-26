<script setup lang="ts">
/** Candidate − baseline difference with its 95% CI on a symmetric axis; the zero line is the "no change" reference. */
import { computed } from 'vue';
import type { Interval } from '@evals/shared';
import { isNum, pp } from '../format';

const props = defineProps<{ delta: Interval; mde?: number; color: string }>();
const W = 520;
const H = 64;
const PAD = 16;
const span = computed(() => {
  const m = Math.max(0.25, Math.abs(props.delta.low || 0), Math.abs(props.delta.high || 0), props.mde ?? 0);
  return Math.min(1, Math.ceil(m * 4) / 4);
});
const x = (v: number) => PAD + ((W - 2 * PAD) * (v + span.value)) / (2 * span.value);
const ticks = computed(() => [-span.value, -span.value / 2, 0, span.value / 2, span.value]);
</script>

<template>
  <svg :viewBox="`0 0 ${W} ${H}`" width="100%" role="img" :aria-label="`Difference ${pp(delta.estimate)}, 95% CI ${pp(delta.low)} to ${pp(delta.high)}`">
    <rect v-if="mde" :x="x(-mde)" y="8" :width="x(mde) - x(-mde)" height="28" fill="var(--surface-2)" rx="4" />
    <g v-for="t in ticks" :key="t">
      <line :x1="x(t)" :x2="x(t)" y1="6" y2="40" :stroke="t === 0 ? 'var(--axis)' : 'var(--grid)'" :stroke-width="t === 0 ? 1.5 : 1" />
      <text :x="x(t)" y="56" text-anchor="middle" class="tick">{{ t === 0 ? '0' : pp(t, 0) }}</text>
    </g>
    <template v-if="isNum(delta.estimate)">
      <line :x1="x(delta.low)" :x2="x(delta.high)" y1="22" y2="22" :stroke="color" stroke-width="4" stroke-linecap="round" opacity="0.55" />
      <circle :cx="x(delta.estimate)" cy="22" r="7" :fill="color" stroke="var(--surface-1)" stroke-width="2" />
    </template>
  </svg>
</template>

<style scoped>
.tick { font-size: 11px; fill: var(--text-tertiary); }
</style>
