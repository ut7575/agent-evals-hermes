<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { Comparison, TaskArmCell, TaskBreakdownRow } from '@evals/shared';
import { api } from '../api';
import { usePolled } from '../composables';
import { ago, int, ms, pct, pp, pValue, seriesColor, usd } from '../format';
import { configChanges, nextStep, OUTCOME_ORDER, points, sureness, taskOutcome, verdictHeadline } from '../plain';
import ConfigDiff from '../components/ConfigDiff.vue';
import DeltaChart from '../components/DeltaChart.vue';
import ForestPlot from '../components/ForestPlot.vue';

const props = defineProps<{ id: string }>();
/** Same threshold the backend uses before it will call a winner (MIN_PAIRED_TASKS). */
const MIN_TASKS = 5;
const router = useRouter();
const route = useRoute();
const { data: x, error, refresh } = usePolled(() => api.experiment(props.id), {
  shouldPoll: (d) => d.status === 'running' || d.status === 'queued',
});

const live = computed(() => x.value?.status === 'running' || x.value?.status === 'queued');
const armIndex = (id: string) => x.value?.arms.findIndex((a) => a.id === id) ?? 0;
const arm = (id: string) => x.value?.arms.find((a) => a.id === id);
const statsFor = (id: string) => x.value?.stats.find((s) => s.armId === id);
const baseline = computed(() => x.value?.arms.find((a) => a.isBaseline) ?? x.value?.arms[0]);
const candidates = computed(() => x.value?.arms.filter((a) => a.id !== baseline.value?.id) ?? []);
/** "New version" when there is one candidate; "Version B/C…" when several. */
const roleName = (armId: string) => {
  if (armId === baseline.value?.id) return 'Old version';
  if (candidates.value.length <= 1) return 'New version';
  return `Version ${String.fromCharCode(66 + candidates.value.findIndex((a) => a.id === armId))}`;
};
/** Headline for one comparison; shows the observed direction (marked early) when there are too few tasks. */
const head = (c: Comparison) => verdictHeadline(c.verdict, `The ${roleName(c.candidateArmId).toLowerCase()}`, c.passRateDelta.estimate);
const passedPct = (id: string) => (statsFor(id)?.passRate.estimate ?? 0) * 100;
const failedPct = (id: string) => {
  const s = statsFor(id);
  return s && s.n ? ((s.n - s.passes) / s.n) * 100 : 0;
};
const tries = (n: number | undefined) => (x.value?.repeats === 1 ? (n === 1 ? 'task' : 'tasks') : n === 1 ? 'try' : 'tries');
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const diffConfigs = computed(() => x.value?.arms.map((a) => ({ label: `${roleName(a.id)}: ${a.label}`, config: a.configSnapshot })) ?? []);
const changesFor = (c: Comparison) => {
  const o = arm(c.baselineArmId)?.configSnapshot;
  const n = arm(c.candidateArmId)?.configSnapshot;
  return o && n ? configChanges(o, n) : [];
};

const twoArms = computed(() => (x.value?.arms.length ?? 0) === 2);
const cellFor = (r: TaskBreakdownRow, armId: string | undefined) => r.cells.find((c) => c.armId === armId);
const outcome = (r: TaskBreakdownRow) => taskOutcome(cellFor(r, baseline.value?.id), cellFor(r, candidates.value[0]?.id));
const taskRows = computed(() => {
  const rows = [...(x.value?.tasks ?? [])];
  return twoArms.value ? rows.sort((a, b) => OUTCOME_ORDER[outcome(a).kind] - OUTCOME_ORDER[outcome(b).kind]) : rows;
});
function cellText(c: TaskArmCell | undefined): { text: string; cls: string } {
  if (!c?.n) return { text: '—', cls: '' };
  if (c.n === 1) return c.passes ? { text: '✓ Passed', cls: 'good' } : { text: '✕ Failed', cls: 'bad' };
  const cls = c.passes === c.n ? 'good' : c.passes === 0 ? 'bad' : 'warn';
  return { text: `${c.passes} of ${c.n} passed`, cls };
}
function openRun(c: TaskArmCell | undefined) {
  if (c?.runIds[0]) void router.push(`/runs/${c.runIds[0]}`);
}

async function cancel() {
  if (!confirm('Stop this experiment? Results so far are kept.')) return;
  await api.cancelExperiment(props.id);
  await refresh();
}
async function retry() {
  const r = await api.retryErrors(props.id);
  alert(`${r.requeued} runs will be tried again.`);
  await refresh();
}
async function remove() {
  if (!confirm('Delete this experiment and all of its results? This cannot be undone.')) return;
  await api.deleteExperiment(props.id);
  await router.push('/experiments');
}
</script>

<template>
  <div class="page narrow">
    <div class="crumbs"><RouterLink to="/experiments">Experiments</RouterLink> /</div>
    <div v-if="error && !x" class="alert error">{{ error }}</div>
    <template v-if="x">
      <div class="page-head">
        <div>
          <h1>{{ x.name }}</h1>
          <p class="muted small">
            {{ plural(x.tasks.length, 'task', 'tasks') }} · each task ran {{ x.repeats === 1 ? 'once' : `${x.repeats} times` }} per version ·
            {{ x.progress.total }} runs · cost {{ usd(x.costUsd) }} · {{ ago(x.createdAt) }}
          </p>
        </div>
        <div class="row">
          <a class="btn sm" :href="`/api/experiments/${x.id}/export`">Download results</a>
          <button v-if="live" class="btn sm danger" @click="cancel">Stop</button>
          <button v-else class="btn sm danger" @click="remove">Delete</button>
        </div>
      </div>

      <div v-if="x.notes" class="expect small"><strong>What we expected:</strong> {{ x.notes }}</div>

      <div v-if="live" class="card progress-card">
        <strong>Running… {{ x.progress.done }} of {{ x.progress.total }} runs done</strong>
        <div class="progress" style="margin-top: 8px">
          <div :style="{ width: `${(100 * x.progress.done) / Math.max(1, x.progress.total)}%`, background: 'var(--series-1)' }" />
        </div>
        <p class="small muted" style="margin: 6px 0 0">The answer below updates as results come in.</p>
      </div>
      <div v-if="x.progress.errors" class="alert warn small" style="margin-bottom: 16px">
        {{ x.progress.errors }} run(s) could not run because of a technical problem (for example the AI service was busy).
        That is not the agent's fault, so they are <strong>not counted</strong> in the result.
        <button v-if="!live" class="btn sm" style="margin-left: 8px" @click="retry">Try them again</button>
      </div>

      <!-- THE ANSWER -->
      <section v-for="c in x.comparisons" :key="c.candidateArmId" class="card answer" :class="[head(c).tone, { early: head(c).early }]">
        <div class="q">Is the {{ roleName(c.candidateArmId).toLowerCase() }} better than the old version?</div>
        <div class="verdict">
          <span class="icon">{{ head(c).icon }}</span>
          <span>{{ head(c).text }}</span>
          <span v-if="head(c).early" class="pill warn early-pill">Early result · not proven yet</span>
        </div>

        <div class="score">
          <div v-for="id in [c.baselineArmId, c.candidateArmId]" :key="id" class="score-row">
            <div class="who">
              <span class="role" :style="{ color: seriesColor(armIndex(id)) }">{{ roleName(id) }}</span>
              <span class="small muted">{{ arm(id)?.label }}</span>
            </div>
            <div class="bar" :title="`${statsFor(id)?.passes} passed, ${(statsFor(id)?.n ?? 0) - (statsFor(id)?.passes ?? 0)} failed`">
              <span class="pass" :style="{ width: `${passedPct(id)}%`, background: seriesColor(armIndex(id)) }" />
              <span class="fail" :style="{ width: `${failedPct(id)}%` }" />
            </div>
            <div class="val tnum">
              <strong>{{ pct(statsFor(id)?.passRate.estimate) }}</strong>
              <span class="small muted">{{ statsFor(id)?.passes }} of {{ statsFor(id)?.n }} {{ tries(statsFor(id)?.n) }} passed</span>
            </div>
          </div>
          <div class="legend small">
            <span><i class="sw pass" />Passed</span>
            <span><i class="sw fail" />Failed</span>
          </div>
          <div class="diff small">
            Difference: <strong class="tnum">{{ points(c.passRateDelta.estimate) }}</strong>
            · {{ plural(c.wins, 'task', 'tasks') }} got better · {{ c.losses }} got worse · {{ c.ties }} stayed the same
          </div>
        </div>

        <div class="grid grid-2 lower">
          <div>
            <h3>How sure are we?</h3>
            <div class="meter" :aria-label="sureness(c).label">
              <span v-for="i in 3" :key="i" :class="{ on: i <= sureness(c).bars }" />
              <strong>{{ sureness(c).label }}</strong>
            </div>
            <p class="small" style="margin: 6px 0 0">{{ sureness(c).explain }}</p>
          </div>
          <div>
            <h3>What should I do?</h3>
            <p style="margin: 0">{{ nextStep(c, x.repeats) }}</p>
          </div>
        </div>

        <div v-if="changesFor(c).length" class="changes small">
          <strong>What changed in the {{ roleName(c.candidateArmId).toLowerCase() }}:</strong>
          <span v-for="ch in changesFor(c)" :key="ch.what" class="change">
            {{ ch.what }}: <s class="faint">{{ ch.from }}</s> → <strong>{{ ch.to }}</strong>
          </span>
        </div>
      </section>
      <div v-if="!x.comparisons.length" class="card empty">The answer appears once both versions have finished some tasks.</div>

      <!-- TASK BY TASK -->
      <section class="card">
        <h2>Task by task</h2>
        <p class="small muted" style="margin-top: -6px">Click any result to see exactly what the agent did, and why it passed or failed.</p>
        <table class="data tasks">
          <thead>
            <tr>
              <th>Task</th>
              <th v-for="a in x.arms" :key="a.id"><span :style="{ color: seriesColor(armIndex(a.id)) }">{{ roleName(a.id) }}</span></th>
              <th v-if="twoArms">What happened</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in taskRows" :key="r.taskId">
              <td>{{ r.title }} <span class="tag">{{ r.category }}</span></td>
              <td v-for="a in x.arms" :key="a.id">
                <button
                  class="result pill"
                  :class="cellText(cellFor(r, a.id)).cls"
                  :disabled="!cellFor(r, a.id)?.runIds.length"
                  @click="openRun(cellFor(r, a.id))"
                >
                  {{ cellText(cellFor(r, a.id)).text }}
                </button>
              </td>
              <td v-if="twoArms">
                <span :class="['outcome', outcome(r).tone]">{{ outcome(r).text }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <!-- COST AND SPEED -->
      <section class="card">
        <h2>Cost and speed</h2>
        <table class="data">
          <thead>
            <tr>
              <th />
              <th v-for="s in x.stats" :key="s.armId" class="num"><span :style="{ color: seriesColor(armIndex(s.armId)) }">{{ roleName(s.armId) }}</span></th>
            </tr>
          </thead>
          <tbody>
            <tr><td class="muted">Cost per run</td><td v-for="s in x.stats" :key="s.armId" class="num">{{ usd(s.costUsd.perRun) }}</td></tr>
            <tr><td class="muted">Time per run (typical)</td><td v-for="s in x.stats" :key="s.armId" class="num">{{ ms(s.latencyMs.p50) }}</td></tr>
            <tr><td class="muted">Text processed per run (tokens)</td><td v-for="s in x.stats" :key="s.armId" class="num">{{ int(s.tokens.perRun) }}</td></tr>
            <tr><td class="muted">Ran out of time</td><td v-for="s in x.stats" :key="s.armId" class="num">{{ s.timeouts }}</td></tr>
          </tbody>
        </table>
      </section>

      <!-- EXPERTS -->
      <details id="experts" class="card experts" :open="route.hash === '#experts'">
        <summary><strong>Details for experts</strong> <span class="small muted">(statistics, confidence ranges, full setup)</span></summary>

        <div v-for="c in x.comparisons" :key="c.candidateArmId" style="margin-top: 16px">
          <h3>{{ roleName(c.candidateArmId) }} vs old version</h3>
          <p class="small">{{ c.summary }}</p>
          <div class="grid grid-2" style="align-items: center">
            <div>
              <DeltaChart :delta="c.passRateDelta" :mde="c.pairedTasks >= MIN_TASKS ? c.minDetectableEffect : undefined" :color="seriesColor(armIndex(c.candidateArmId))" />
              <p class="small faint" style="margin: 2px 0 0">Dot: observed difference. Bar: 95% CI (paired bootstrap over tasks). <template v-if="c.pairedTasks >= MIN_TASKS">Grey band: smallest effect this design can reliably detect (±{{ pct(c.minDetectableEffect) }}).</template></p>
            </div>
            <div class="kv small">
              <div><span>Paired tasks</span><strong>{{ c.pairedTasks }}</strong></div>
              <div>
                <span>Δ pass rate (95% CI)</span>
                <strong>{{ pp(c.passRateDelta.estimate) }} <template v-if="c.pairedTasks >= 2">[{{ pp(c.passRateDelta.low, 0) }}, {{ pp(c.passRateDelta.high, 0) }}]</template><span v-else class="faint">(no interval from 1 task)</span></strong>
              </div>
              <div>
                <span>Sign-flip permutation test</span>
                <strong v-if="c.pairedTasks >= MIN_TASKS">{{ pValue(c.pValue) }}<template v-if="x.comparisons.length > 1"> · Holm {{ pValue(c.pValueAdjusted) }}</template></strong>
                <strong v-else class="faint">not run (needs ≥ {{ MIN_TASKS }} paired tasks)</strong>
              </div>
              <div><span>Minimum detectable effect</span><strong>{{ pct(c.minDetectableEffect) }}<span v-if="c.pairedTasks < MIN_TASKS" class="faint"> (rough, few tasks)</span></strong></div>
              <div>
                <span>Mean score Δ (partial credit)</span>
                <strong>{{ pp(c.scoreDelta.estimate) }} <template v-if="c.pairedTasks >= 2">[{{ pp(c.scoreDelta.low, 0) }}, {{ pp(c.scoreDelta.high, 0) }}]</template></strong>
              </div>
              <div><span>Cost / latency Δ per run</span><strong>{{ c.costDeltaPerRunUsd >= 0 ? '+' : '−' }}{{ usd(Math.abs(c.costDeltaPerRunUsd)) }} · {{ c.latencyDeltaP50Ms >= 0 ? '+' : '−' }}{{ ms(Math.abs(c.latencyDeltaP50Ms)) }}</strong></div>
            </div>
          </div>
        </div>

        <div class="grid grid-2" style="margin-top: 18px">
          <ForestPlot :stats="x.stats" :label-for="(s) => roleName(s.armId)" metric="passRate" title="Run pass rate (Wilson 95% CI)" />
          <ForestPlot :stats="x.stats" :label-for="(s) => roleName(s.armId)" metric="meanScore" title="Mean task score (task-clustered bootstrap 95% CI)" />
        </div>

        <table class="data small" style="margin-top: 14px">
          <thead>
            <tr>
              <th>Version</th><th class="num">Graded runs</th><th class="num">Pass rate [95% CI]</th><th class="num">Mean score</th>
              <th class="num">p95 latency</th><th class="num">Tool calls</th><th class="num">Infra errors</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in x.stats" :key="s.armId">
              <td>{{ roleName(s.armId) }}: {{ s.label }}</td>
              <td class="num">{{ s.n }}</td>
              <td class="num">{{ pct(s.passRate.estimate) }} [{{ pct(s.passRate.low) }}–{{ pct(s.passRate.high) }}]</td>
              <td class="num">{{ pct(s.meanScore.estimate) }}</td>
              <td class="num">{{ ms(s.latencyMs.p95) }}</td>
              <td class="num">{{ s.toolCalls.mean.toFixed(1) }}</td>
              <td class="num">{{ s.infraErrors }}</td>
            </tr>
          </tbody>
        </table>

        <h3 style="margin-top: 18px">Pass rate by category</h3>
        <table class="data small">
          <thead>
            <tr><th>Category</th><th v-for="a in x.arms" :key="a.id" class="num">{{ roleName(a.id) }}</th></tr>
          </thead>
          <tbody>
            <tr v-for="cat in x.categories" :key="cat.category">
              <td>{{ cat.category }}</td>
              <td v-for="cell in cat.cells" :key="cell.armId" class="num">{{ pct(cell.passRate) }} <span class="faint">(n={{ cell.n }})</span></td>
            </tr>
          </tbody>
        </table>

        <h3 style="margin-top: 18px">Full setup of each version</h3>
        <p class="small muted">Setups are frozen when the experiment starts, so later edits never change these results. Task set fingerprint <span class="mono">{{ x.suiteHash }}</span>.</p>
        <ConfigDiff :configs="diffConfigs" />

        <h3 style="margin-top: 18px">How the numbers are calculated</h3>
        <ul class="small muted">
          <li>The unit of analysis is the <strong>task</strong>. Repeats of a task are averaged first, because 3 repeats of one task are not 3 independent pieces of evidence.</li>
          <li><strong>Δ pass rate</strong> is the mean of per-task differences (new − old), with a 95% interval from resampling tasks (paired bootstrap).</li>
          <li><strong>p-value</strong>: two-sided paired sign-flip permutation test (exact up to 16 tasks), Holm-adjusted when several new versions are compared.</li>
          <li><em>Better</em> / <em>Worse</em> needs p &lt; 0.05, a CI that excludes 0, and at least 5 paired tasks. Otherwise: <em>No clear winner yet</em>, with the smallest effect the design could detect.</li>
          <li>Technical errors (rate limits, provider 5xx, crashes) are retried and excluded. Running out of time counts as a failure.</li>
        </ul>
      </details>
    </template>
  </div>
</template>

<style scoped>
.narrow { max-width: 1040px; }
.expect { background: var(--surface-2); border-radius: 8px; padding: 10px 14px; margin-bottom: 16px; }
.progress-card { margin-bottom: 16px; }

.answer { padding: 22px 26px; }
.q { font-size: 13px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-secondary); }
.verdict { font-size: 30px; font-weight: 720; letter-spacing: -0.02em; margin: 4px 0 18px; display: flex; align-items: center; gap: 12px; }
.answer.good .verdict { color: var(--good-text); }
.answer.bad .verdict { color: var(--critical-text); }
.icon { font-size: 22px; width: 38px; height: 38px; display: grid; place-items: center; border-radius: 99px; background: var(--neutral-soft); flex: none; }
.answer.good .icon { background: var(--good-soft); }
.answer.bad .icon { background: var(--critical-soft); }

.score { display: grid; gap: 10px; }
.score-row { display: grid; grid-template-columns: minmax(180px, 260px) 1fr 170px; gap: 14px; align-items: center; }
.who { display: flex; flex-direction: column; line-height: 1.3; }
.role { font-weight: 700; }
.bar { height: 18px; display: flex; background: var(--surface-2); border: 1px solid var(--border-strong); border-radius: 99px; overflow: hidden; }
.bar span { display: block; height: 100%; transition: width 0.4s; }
.bar .fail, .sw.fail { background: repeating-linear-gradient(135deg, var(--critical-soft) 0 5px, var(--critical) 5px 7px); opacity: 0.55; }
.sw.pass { background: var(--text-secondary); }
.legend { display: flex; gap: 16px; color: var(--text-secondary); }
.legend span { display: inline-flex; align-items: center; gap: 6px; }
.sw { display: inline-block; width: 14px; height: 10px; border-radius: 3px; border: 1px solid var(--border-strong); }
.early-pill { font-size: 12px; font-weight: 600; letter-spacing: 0; }.val { display: flex; flex-direction: column; line-height: 1.25; }
.val strong { font-size: 20px; }
.diff { color: var(--text-secondary); margin-top: 2px; }
.diff strong { color: var(--text-primary); }

.lower { margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--border); }
.meter { display: flex; align-items: center; gap: 4px; }
.meter span { width: 26px; height: 10px; border-radius: 3px; background: var(--surface-2); border: 1px solid var(--border); }
.meter span.on { background: var(--accent); border-color: var(--accent); }
.meter strong { margin-left: 8px; }
.changes { margin-top: 16px; padding: 10px 14px; background: var(--accent-soft); border-radius: 8px; display: flex; flex-wrap: wrap; gap: 4px 16px; }

.tasks td { vertical-align: middle; }
.result { border: none; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; }
.result:hover:not(:disabled) { outline: 2px solid var(--accent); outline-offset: 1px; }
.result:disabled { cursor: default; }
.outcome { font-weight: 600; font-size: 13px; }
.outcome.good { color: var(--good-text); }
.outcome.bad { color: var(--critical-text); }
.outcome.neutral { color: var(--text-secondary); font-weight: 500; }

.experts > summary { padding: 2px 0; }
.kv { display: grid; gap: 6px; }
.kv > div { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1px solid var(--border); padding-bottom: 5px; }
.kv span { color: var(--text-secondary); }
@media (max-width: 800px) { .score-row { grid-template-columns: 1fr; } }
</style>
