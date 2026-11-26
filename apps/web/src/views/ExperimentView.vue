<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '../api';
import { usePolled } from '../composables';
import { ago, int, ms, pct, pp, pValue, seriesColor, usd } from '../format';
import ConfigDiff from '../components/ConfigDiff.vue';
import DeltaChart from '../components/DeltaChart.vue';
import ForestPlot from '../components/ForestPlot.vue';
import StatusPill from '../components/StatusPill.vue';
import TaskMatrix from '../components/TaskMatrix.vue';
import VerdictBadge from '../components/VerdictBadge.vue';

const props = defineProps<{ id: string }>();
const router = useRouter();
const { data: x, error, refresh } = usePolled(() => api.experiment(props.id), {
  shouldPoll: (d) => d.status === 'running' || d.status === 'queued',
});

const armIndex = (id: string) => x.value?.arms.findIndex((a) => a.id === id) ?? 0;
const armLabel = (id: string) => x.value?.arms.find((a) => a.id === id)?.label ?? '';
const live = computed(() => x.value?.status === 'running' || x.value?.status === 'queued');
const diffConfigs = computed(() => x.value?.arms.map((a) => ({ label: a.label, config: a.configSnapshot })) ?? []);

async function cancel() {
  if (!confirm('Cancel this experiment? Finished runs are kept.')) return;
  await api.cancelExperiment(props.id);
  await refresh();
}
async function retry() {
  const r = await api.retryErrors(props.id);
  alert(`${r.requeued} runs re-queued`);
  await refresh();
}
async function remove() {
  if (!confirm('Delete this experiment and all of its runs? This cannot be undone.')) return;
  await api.deleteExperiment(props.id);
  await router.push('/experiments');
}
</script>

<template>
  <div class="page">
    <div class="crumbs"><RouterLink to="/experiments">Experiments</RouterLink> /</div>
    <div v-if="error && !x" class="alert error">{{ error }}</div>
    <template v-if="x">
      <div class="page-head">
        <div>
          <div class="row"><h1>{{ x.name }}</h1><StatusPill :status="x.status" /></div>
          <p class="muted small">
            Suite <RouterLink :to="`/suites/${x.suiteId}`">{{ x.suiteName }}</RouterLink>
            <span class="faint mono">@{{ x.suiteHash }}</span> · {{ x.repeats }} repeats per task · created {{ ago(x.createdAt) }}
            · spent <strong>{{ usd(x.costUsd) }}</strong>
          </p>
        </div>
        <div class="row">
          <button v-if="x.progress.errors && !live" class="btn sm" @click="retry">Retry infra errors</button>
          <a class="btn sm" :href="`/api/experiments/${x.id}/export`">Export JSON</a>
          <button v-if="live" class="btn sm danger" @click="cancel">Cancel</button>
          <button v-else class="btn sm danger" @click="remove">Delete</button>
        </div>
      </div>

      <div v-if="x.notes" class="alert small" style="margin-bottom: 16px"><strong>Hypothesis / notes:</strong> {{ x.notes }}</div>

      <div v-if="live || x.progress.errors" class="card" style="margin-bottom: 16px">
        <div class="row" style="justify-content: space-between">
          <strong>{{ live ? 'Running' : 'Finished' }}: {{ x.progress.done }}/{{ x.progress.total }} runs</strong>
          <span class="small muted tnum">{{ x.progress.running }} running · {{ x.progress.queued }} queued · {{ x.progress.errors }} infra errors</span>
        </div>
        <div class="progress" style="margin-top: 8px">
          <div :style="{ width: `${(100 * (x.progress.done - x.progress.errors)) / Math.max(1, x.progress.total)}%`, background: 'var(--series-1)' }" />
          <div :style="{ width: `${(100 * x.progress.errors) / Math.max(1, x.progress.total)}%`, background: 'var(--warning)' }" />
          <div :style="{ width: `${(100 * x.progress.running) / Math.max(1, x.progress.total)}%`, background: 'var(--seq-2)' }" />
        </div>
        <p v-if="x.progress.errors" class="small muted" style="margin: 8px 0 0">
          Infrastructure errors (provider outages, rate limits, crashes) are retried automatically and <strong>excluded</strong> from the statistics. They are never counted as agent failures.
        </p>
        <p v-if="live" class="small faint" style="margin: 4px 0 0">Results below update live; verdicts firm up as runs complete.</p>
      </div>

      <!-- Verdicts -->
      <div v-for="c in x.comparisons" :key="c.candidateArmId" class="card verdict">
        <div class="row" style="justify-content: space-between; align-items: flex-start">
          <div>
            <h3>Is <span :style="{ color: seriesColor(armIndex(c.candidateArmId)) }">{{ armLabel(c.candidateArmId) }}</span> better than {{ armLabel(c.baselineArmId) }}?</h3>
            <div class="row" style="gap: 12px">
              <VerdictBadge :verdict="c.verdict" large />
              <span class="headline tnum">{{ pp(c.passRateDelta.estimate) }}</span>
              <span class="muted">task pass rate</span>
            </div>
          </div>
        </div>
        <p class="summary">{{ c.summary }}</p>
        <div class="grid grid-2" style="align-items: center">
          <div>
            <DeltaChart :delta="c.passRateDelta" :mde="c.minDetectableEffect" :color="seriesColor(armIndex(c.candidateArmId))" />
            <p class="small faint" style="margin: 2px 0 0">Dot: observed difference. Bar: 95% CI (paired bootstrap over tasks). Grey band: smallest effect this design can reliably detect (±{{ pct(c.minDetectableEffect) }}).</p>
          </div>
          <div class="kv small">
            <div><span>Paired tasks</span><strong>{{ c.pairedTasks }}</strong></div>
            <div><span>Tasks better / worse / same</span><strong>{{ c.wins }} / {{ c.losses }} / {{ c.ties }}</strong></div>
            <div><span>Significance (sign-flip permutation)</span><strong>{{ pValue(c.pValue) }}<template v-if="x.comparisons.length > 1"> · Holm {{ pValue(c.pValueAdjusted) }}</template></strong></div>
            <div><span>Mean score Δ (partial credit)</span><strong>{{ pp(c.scoreDelta.estimate) }} <span class="faint">[{{ pp(c.scoreDelta.low, 0) }}, {{ pp(c.scoreDelta.high, 0) }}]</span></strong></div>
            <div><span>Cost per run Δ</span><strong>{{ c.costDeltaPerRunUsd >= 0 ? '+' : '−' }}{{ usd(Math.abs(c.costDeltaPerRunUsd)) }}</strong></div>
            <div><span>Median latency Δ</span><strong>{{ c.latencyDeltaP50Ms >= 0 ? '+' : '−' }}{{ ms(Math.abs(c.latencyDeltaP50Ms)) }}</strong></div>
          </div>
        </div>
      </div>
      <div v-if="!x.comparisons.length" class="card empty">Comparisons appear when there are at least two arms with graded runs.</div>

      <!-- Arms -->
      <div class="card">
        <h2>Configurations</h2>
        <div class="grid grid-2">
          <ForestPlot :stats="x.stats" metric="passRate" title="Run pass rate (Wilson 95% CI)" />
          <ForestPlot :stats="x.stats" metric="meanScore" title="Mean task score (task-clustered bootstrap 95% CI)" />
        </div>
        <table class="data" style="margin-top: 14px">
          <thead>
            <tr>
              <th>Arm</th>
              <th class="num">Graded runs</th>
              <th class="num">Pass rate</th>
              <th class="num">Mean score</th>
              <th class="num">Cost / run</th>
              <th class="num">Tokens / run</th>
              <th class="num">Latency p50 / p95</th>
              <th class="num">Tool calls</th>
              <th class="num">Timeouts</th>
              <th class="num">Infra errors</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(s, i) in x.stats" :key="s.armId">
              <td><span class="row"><span class="swatch" :style="{ background: seriesColor(i) }" />{{ s.label }}<span v-if="s.isBaseline" class="pill">baseline</span></span></td>
              <td class="num">{{ s.n }}</td>
              <td class="num">{{ pct(s.passRate.estimate) }} <span class="faint">[{{ pct(s.passRate.low) }}–{{ pct(s.passRate.high) }}]</span></td>
              <td class="num">{{ pct(s.meanScore.estimate) }}</td>
              <td class="num">{{ usd(s.costUsd.perRun) }}</td>
              <td class="num">{{ int(s.tokens.perRun) }}</td>
              <td class="num">{{ ms(s.latencyMs.p50) }} / {{ ms(s.latencyMs.p95) }}</td>
              <td class="num">{{ s.toolCalls.mean.toFixed(1) }}</td>
              <td class="num">{{ s.timeouts }}</td>
              <td class="num">{{ s.infraErrors }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="card">
        <h2>By category</h2>
        <table class="data">
          <thead>
            <tr>
              <th>Category</th>
              <th v-for="(a, i) in x.arms" :key="a.id" class="num"><span class="row" style="justify-content: flex-end"><span class="swatch" :style="{ background: seriesColor(i) }" />{{ a.label }}</span></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in x.categories" :key="c.category">
              <td><span class="tag">{{ c.category }}</span></td>
              <td v-for="cell in c.cells" :key="cell.armId" class="num">
                <div class="catbar">
                  <span class="tnum">{{ pct(cell.passRate) }}</span>
                  <span class="track"><span :style="{ width: `${(cell.passRate || 0) * 100}%`, background: seriesColor(armIndex(cell.armId)) }" /></span>
                </div>
                <div class="faint small">n={{ cell.n }}</div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="card">
        <h2>Per task</h2>
        <p class="small muted" style="margin-top: -6px">Click any cell to open a run and see exactly why it passed or failed.</p>
        <TaskMatrix :rows="x.tasks" :arms="x.arms" />
      </div>

      <div class="card">
        <h2>What differs between the arms</h2>
        <p class="small muted" style="margin-top: -6px">Configs are snapshotted when the experiment starts, so later edits never change these results.</p>
        <ConfigDiff :configs="diffConfigs" />
      </div>

      <details class="card small">
        <summary><strong>How to read these numbers</strong></summary>
        <ul class="muted">
          <li>The unit of analysis is the <strong>task</strong>. Repeats of a task are averaged first, because 3 repeats of the same task are not 3 independent pieces of evidence.</li>
          <li><strong>Δ pass rate</strong> is the mean of per-task differences (candidate − baseline). Its 95% interval comes from resampling tasks (paired bootstrap).</li>
          <li><strong>p-value</strong>: a two-sided sign-flip permutation test. Under "no difference", each task's difference is equally likely to be positive or negative. It is exact for ≤16 tasks, and Holm-adjusted when several candidates are compared.</li>
          <li>A verdict of <em>Better</em> or <em>Worse</em> needs both p &lt; 0.05 and a CI that excludes 0, with at least 5 paired tasks. Otherwise the answer is <em>No detectable difference</em>, with the smallest effect the experiment could have detected.</li>
          <li><strong>Infra errors</strong> (rate limits, provider 5xx, crashes) are retried and excluded. <strong>Timeouts</strong> count as failures, because a slow agent is a quality problem.</li>
        </ul>
      </details>
    </template>
  </div>
</template>

<style scoped>
.verdict { border-left: 4px solid var(--accent); }
.headline { font-size: 26px; font-weight: 700; letter-spacing: -0.02em; }
.summary { margin: 12px 0 8px; max-width: 900px; }
.kv { display: grid; gap: 6px; }
.kv > div { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1px solid var(--border); padding-bottom: 5px; }
.kv span { color: var(--text-secondary); }
.catbar { display: inline-flex; align-items: center; gap: 8px; }
.track { display: inline-block; width: 90px; height: 6px; background: var(--surface-2); border-radius: 99px; overflow: hidden; }
.track span { display: block; height: 100%; border-radius: 99px; }
</style>
