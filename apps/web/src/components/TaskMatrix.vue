<script setup lang="ts">
/** Tasks × arms. Cell shade = pass rate (single-hue sequential ramp); the label carries the exact count. */
import { computed, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import type { ExperimentArmDto, TaskArmCell, TaskBreakdownRow } from '@evals/shared';
import { isNum, pct, pp, seriesColor } from '../format';
import HoverTip from './HoverTip.vue';

const props = defineProps<{ rows: TaskBreakdownRow[]; arms: ExperimentArmDto[] }>();
const router = useRouter();
const sort = ref<'category' | 'delta'>('category');

const sorted = computed(() => {
  const r = [...props.rows];
  if (sort.value === 'delta') r.sort((a, b) => (b.delta ?? -9) - (a.delta ?? -9));
  return r;
});

function shade(c: TaskArmCell): { bg: string; fg: string } {
  if (!c.n) return { bg: 'transparent', fg: 'var(--text-tertiary)' };
  const step = Math.round(c.passRate * 7);
  return { bg: `var(--seq-${step})`, fg: step >= 4 ? '#fff' : 'var(--text-primary)' };
}
const tip = reactive({ visible: false, x: 0, y: 0, row: null as TaskBreakdownRow | null, cell: null as TaskArmCell | null });
function open(c: TaskArmCell) {
  if (c.runIds[0]) void router.push(`/runs/${c.runIds[0]}`);
}
const armLabel = (id: string) => props.arms.find((a) => a.id === id)?.label ?? '';
</script>

<template>
  <div>
    <div class="row" style="margin-bottom: 10px">
      <span class="small muted">Sort by</span>
      <button class="btn sm" :class="{ primary: sort === 'category' }" @click="sort = 'category'">Category</button>
      <button class="btn sm" :class="{ primary: sort === 'delta' }" @click="sort = 'delta'">Biggest change</button>
      <span class="spacer" />
      <span class="small muted row">
        Pass rate
        <span class="ramp"><span v-for="i in 8" :key="i" :style="{ background: `var(--seq-${i - 1})` }" /></span>
        0 → 100%
      </span>
    </div>
    <table class="data matrix">
      <thead>
        <tr>
          <th>Task</th>
          <th>Category</th>
          <th v-for="(a, i) in arms" :key="a.id" class="num">
            <span class="row" style="justify-content: flex-end"><span class="swatch" :style="{ background: seriesColor(i) }" />{{ a.label }}</span>
          </th>
          <th v-if="arms.length > 1" class="num">Δ vs baseline</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="r in sorted" :key="r.taskId">
          <td>
            {{ r.title }}
            <span v-if="r.flaky" class="pill warn" title="Outcome varied across repeats of the same config">⟳ flaky</span>
            <div class="faint mono small">{{ r.taskId }}</div>
          </td>
          <td><span class="tag">{{ r.category }}</span></td>
          <td v-for="c in r.cells" :key="c.armId" class="num">
            <button
              class="cell"
              :style="{ background: shade(c).bg, color: shade(c).fg }"
              :disabled="!c.runIds.length"
              @click="open(c)"
              @mousemove="Object.assign(tip, { visible: true, x: $event.clientX, y: $event.clientY, row: r, cell: c })"
              @mouseleave="tip.visible = false"
            >
              {{ c.n ? `${c.passes}/${c.n}` : '·' }}
            </button>
          </td>
          <td v-if="arms.length > 1" class="num tnum">
            <span v-if="isNum(r.delta)" :class="r.delta > 0 ? 'up' : r.delta < 0 ? 'down' : 'muted'">
              {{ r.delta > 0 ? '▲' : r.delta < 0 ? '▼' : '' }} {{ pp(r.delta, 0) }}
            </span>
            <span v-else class="faint">—</span>
          </td>
        </tr>
      </tbody>
    </table>
    <HoverTip :visible="tip.visible" :x="tip.x" :y="tip.y">
      <template v-if="tip.row && tip.cell">
        <strong>{{ tip.row.title }}</strong><br />
        {{ armLabel(tip.cell.armId) }}<br />
        Passed {{ tip.cell.passes }} of {{ tip.cell.n }} graded runs ({{ pct(tip.cell.passRate) }})<br />
        Mean score {{ pct(tip.cell.meanScore) }}<br />
        <span class="muted">Click to inspect a run</span>
      </template>
    </HoverTip>
  </div>
</template>

<style scoped>
.cell { min-width: 56px; padding: 5px 8px; border-radius: 6px; border: 1px solid var(--border); font: inherit; font-weight: 600; font-variant-numeric: tabular-nums; cursor: pointer; }
.cell:hover:not(:disabled) { outline: 2px solid var(--accent); outline-offset: 1px; }
.cell:disabled { cursor: default; }
.matrix td { vertical-align: middle; }
.up { color: var(--good-text); font-weight: 600; }
.down { color: var(--critical-text); font-weight: 600; }
.ramp { display: inline-flex; gap: 2px; }
.ramp span { width: 12px; height: 10px; border-radius: 2px; border: 1px solid var(--border); }
</style>
