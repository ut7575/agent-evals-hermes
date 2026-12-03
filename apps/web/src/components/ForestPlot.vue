<script setup lang="ts">
/**
 * One row per arm: point estimate with its 95% interval on a fixed 0–100% axis.
 * Overlapping intervals are visible at a glance; the comparison card carries the formal test.
 */
import { computed, reactive } from 'vue';
import type { ArmStats } from '@evals/shared';
import { isNum, pct, seriesColor } from '../format';
import HoverTip from './HoverTip.vue';

const props = defineProps<{ stats: ArmStats[]; metric: 'passRate' | 'meanScore'; title: string; labelFor?: (s: ArmStats) => string }>();
const label = (s: ArmStats) => {
  const l = props.labelFor?.(s) ?? s.label;
  return l.length > 24 ? l.slice(0, 23) + '…' : l;
};
const W = 560;
const LABEL = 190;
const ROW = 38;
const PAD = 24;
const x = (v: number) => LABEL + (W - LABEL - PAD) * Math.min(1, Math.max(0, v));
const height = computed(() => props.stats.length * ROW + 34);
const ticks = [0, 0.25, 0.5, 0.75, 1];
const tip = reactive({ visible: false, x: 0, y: 0, i: 0 });
const move = (e: MouseEvent, i: number) => Object.assign(tip, { visible: true, x: e.clientX, y: e.clientY, i });
</script>

<template>
  <figure class="forest">
    <figcaption>{{ title }} <span class="faint">· dot = estimate, bar = 95% interval</span></figcaption>
    <svg :viewBox="`0 0 ${W} ${height}`" width="100%" role="img" :aria-label="title">
      <g v-for="t in ticks" :key="t">
        <line :x1="x(t)" :x2="x(t)" y1="4" :y2="height - 22" stroke="var(--grid)" stroke-width="1" />
        <text :x="x(t)" :y="height - 6" text-anchor="middle" class="tick">{{ pct(t) }}</text>
      </g>
      <g v-for="(s, i) in stats" :key="s.armId" @mousemove="move($event, i)" @mouseleave="tip.visible = false">
        <rect x="0" :y="i * ROW + 4" :width="W" :height="ROW" fill="transparent" />
        <rect x="0" :y="i * ROW + 4 + ROW / 2 - 5" width="10" height="10" rx="3" :fill="seriesColor(i)" />
        <text x="16" :y="i * ROW + 4 + ROW / 2 + 4" class="lbl">{{ label(s) }}</text>
        <template v-if="isNum(s[metric].estimate)">
          <line
            :x1="x(s[metric].low)" :x2="x(s[metric].high)"
            :y1="i * ROW + 4 + ROW / 2" :y2="i * ROW + 4 + ROW / 2"
            :stroke="seriesColor(i)" stroke-width="3" stroke-linecap="round" opacity="0.55"
          />
          <circle :cx="x(s[metric].estimate)" :cy="i * ROW + 4 + ROW / 2" r="6" :fill="seriesColor(i)" stroke="var(--surface-1)" stroke-width="2" />
          <text
            :x="x(s[metric].high) + 8 > W - 40 ? x(s[metric].low) - 10 : x(s[metric].high) + 8"
            :y="i * ROW + 4 + ROW / 2 + 4" class="val"
            :text-anchor="x(s[metric].high) + 8 > W - 40 ? 'end' : 'start'"
          >
            {{ pct(s[metric].estimate) }}
          </text>
        </template>
        <text v-else :x="LABEL" :y="i * ROW + 4 + ROW / 2 + 4" class="tick">no graded runs yet</text>
      </g>
    </svg>
    <HoverTip v-bind="tip">
      <template v-if="stats[tip.i]">
        <strong>{{ labelFor?.(stats[tip.i]) ?? stats[tip.i].label }}</strong><br />
        <template v-if="labelFor">{{ stats[tip.i].label }}<br /></template>
        {{ metric === 'passRate' ? 'Pass rate' : 'Mean score' }}: {{ pct(stats[tip.i][metric].estimate, 1) }}<br />
        95% interval: {{ pct(stats[tip.i][metric].low, 1) }} – {{ pct(stats[tip.i][metric].high, 1) }}<br />
        <span class="muted">{{ stats[tip.i].passes }}/{{ stats[tip.i].n }} graded runs passed</span>
      </template>
    </HoverTip>
  </figure>
</template>

<style scoped>
.forest { margin: 0; }
figcaption { font-size: 12.5px; font-weight: 600; margin-bottom: 6px; }
.tick { font-size: 11px; fill: var(--text-tertiary); }
.lbl { font-size: 12.5px; fill: var(--text-primary); }
.val { font-size: 12px; font-weight: 600; fill: var(--text-primary); }
</style>
