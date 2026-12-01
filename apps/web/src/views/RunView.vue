<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ExperimentDetail, RunDetail } from '@evals/shared';
import { api } from '../api';
import { int, ms, pct, usd } from '../format';
import TraceView from '../components/TraceView.vue';

const props = defineProps<{ id: string }>();
const run = ref<RunDetail | null>(null);
const exp = ref<ExperimentDetail | null>(null);
const error = ref<string | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;

async function load() {
  clearTimeout(timer);
  try {
    run.value = await api.run(props.id);
    error.value = null;
    if (exp.value?.id !== run.value.experimentId) exp.value = await api.experiment(run.value.experimentId).catch(() => null);
    if (run.value.status === 'running' || run.value.status === 'queued') timer = setTimeout(load, 2500);
  } catch (e) {
    error.value = (e as Error).message;
  }
}
watch(() => props.id, load, { immediate: true });

const roleOf = (armId: string) => {
  const arms = exp.value?.arms ?? [];
  const base = arms.find((a) => a.isBaseline);
  if (!base) return '';
  if (armId === base.id) return 'Old version';
  const others = arms.filter((a) => a.id !== base.id);
  return others.length <= 1 ? 'New version' : `Version ${String.fromCharCode(66 + others.findIndex((a) => a.id === armId))}`;
};

const result = computed(() => {
  const r = run.value;
  if (!r) return { cls: '', icon: '', title: '', why: '' };
  if (r.status === 'queued' || r.status === 'running') return { cls: 'info', icon: '◌', title: 'Still running…', why: 'This page updates by itself.' };
  if (r.status === 'cancelled') return { cls: '', icon: '–', title: 'Stopped', why: 'The experiment was stopped before this run finished.' };
  if (r.status === 'error')
    return {
      cls: 'warn',
      icon: '!',
      title: 'Could not run',
      why: `A technical problem stopped this run (${r.errorMessage ?? 'unknown'}). It is not the agent's fault, so it is not counted in the result.`,
    };
  const failed = r.graders.filter((g) => !g.passed);
  if (r.passed)
    return {
      cls: 'good',
      icon: '✓',
      title: 'Passed',
      why: failed.length ? `The answer passed every check that must pass (overall score ${pct(r.score)}).` : 'The answer passed every check.',
    };
  const lead = r.errorKind === 'timeout' ? `The agent ran out of time (${r.task.timeoutSec} s limit). ` : '';
  const key = failed.find((g) => g.required) ?? failed[0];
  return {
    cls: 'bad',
    icon: '✕',
    title: 'Failed',
    why: key ? `${lead}The check “${key.name}” did not pass: ${key.reason}` : `${lead}The answer did not reach the passing score.`,
  };
});

const otherVersions = computed(() => run.value?.siblings.filter((s) => s.armId !== run.value?.armId && s.repeatIndex === run.value?.repeatIndex) ?? []);
const changedFiles = computed(() => run.value?.workspaceFiles.filter((f) => f.changed) ?? []);
</script>

<template>
  <div class="page narrow">
    <div v-if="error" class="alert error">{{ error }}</div>
    <template v-if="run">
      <div class="crumbs">
        <RouterLink to="/experiments">Experiments</RouterLink> /
        <RouterLink :to="`/experiments/${run.experimentId}`">{{ exp?.name ?? 'experiment' }}</RouterLink> / one run
      </div>
      <h1>{{ run.taskTitle }}</h1>
      <p class="muted" style="margin: 4px 0 16px">
        Run by <strong>{{ roleOf(run.armId) || 'version' }}</strong><template v-if="roleOf(run.armId)">: </template>{{ run.armLabel }}
        <template v-if="(exp?.repeats ?? 1) > 1"> · try {{ run.repeatIndex + 1 }} of {{ exp?.repeats }}</template>
      </p>

      <div class="card result" :class="result.cls">
        <div class="big"><span class="icon">{{ result.icon }}</span>{{ result.title }}</div>
        <p>{{ result.why }}</p>
        <div v-if="otherVersions.length" class="row" style="margin-top: 10px">
          <RouterLink v-for="s in otherVersions" :key="s.id" :to="`/runs/${s.id}`" class="btn sm">
            Compare: same task with {{ roleOf(s.armId).toLowerCase() || s.armLabel }}
            ({{ s.status === 'passed' ? '✓ passed' : s.status === 'failed' ? '✕ failed' : s.status }}) →
          </RouterLink>
        </div>
      </div>

      <section class="card">
        <h2><span class="n">1</span>What we asked the agent</h2>
        <pre class="box">{{ run.prompt }}</pre>
        <p v-if="run.task.rationale" class="small muted" style="margin: 8px 0 0"><strong>Why this task exists:</strong> {{ run.task.rationale }}</p>
      </section>

      <section class="card">
        <h2><span class="n">2</span>What the agent answered</h2>
        <pre class="box answer">{{ run.finalText || '(no answer)' }}</pre>
      </section>

      <section class="card">
        <h2><span class="n">3</span>How we checked the answer</h2>
        <div v-if="!run.graders.length" class="faint small">No checks ran{{ run.status === 'error' ? ' (the run did not happen)' : '' }}.</div>
        <div v-for="g in run.graders" :key="g.id" class="check" :class="g.passed ? 'ok' : 'no'">
          <span class="mark">{{ g.passed ? '✓' : '✕' }}</span>
          <div>
            <strong>{{ g.name }}</strong>
            <span v-if="g.required" class="tag" style="margin-left: 6px">must pass</span>
            <div class="small muted">{{ g.reason }}</div>
            <details v-if="g.details && Object.keys(g.details).length" class="small">
              <summary class="faint">Show evidence</summary>
              <pre class="box">{{ typeof g.details.output === 'string' ? g.details.output : JSON.stringify(g.details, null, 2) }}</pre>
            </details>
          </div>
        </div>
      </section>

      <section class="card">
        <h2><span class="n">4</span>What the agent did, step by step</h2>
        <p class="small muted" style="margin-top: -6px">
          Every message and tool the agent used ({{ run.toolCalls }} tool uses). Click a tool to see what went in and what came out.
        </p>
        <TraceView :events="run.events" />
      </section>

      <details v-if="changedFiles.length" class="card">
        <summary><strong>Files the agent created or changed ({{ changedFiles.length }})</strong></summary>
        <div v-for="f in changedFiles" :key="f.path" style="margin-top: 10px">
          <div class="mono small">{{ f.path }} <span class="faint">· {{ int(f.size) }} bytes</span></div>
          <pre class="box">{{ f.content ?? '(binary file)' }}</pre>
        </div>
      </details>

      <details class="card small">
        <summary><strong>Run details</strong> <span class="muted">(time, cost, setup)</span></summary>
        <div class="kv" style="margin-top: 10px">
          <div><span>Time taken</span><strong>{{ ms(run.durationMs) }}</strong></div>
          <div><span>Cost</span><strong>{{ usd(run.costUsd) }}</strong></div>
          <div><span>Tokens in / out</span><strong>{{ int(run.inputTokens) }} / {{ int(run.outputTokens) }}</strong></div>
          <div><span>AI model</span><strong class="mono">{{ run.model }}</strong></div>
          <div><span>Tools it could use</span><strong>{{ run.config.toolsets.join(', ') }}</strong></div>
          <div><span>Skills</span><strong>{{ run.config.skills.join(', ') || 'none' }}</strong></div>
          <div><span>Memory</span><strong>{{ run.config.memory.enabled ? 'on' : 'off' }}</strong></div>
          <div v-if="run.attempt > 1"><span>Attempts</span><strong>{{ run.attempt }} (earlier ones hit technical errors)</strong></div>
          <div><span>Score</span><strong>{{ pct(run.score) }} (pass needs {{ pct(run.task.passThreshold) }})</strong></div>
        </div>
      </details>
    </template>
  </div>
</template>

<style scoped>
.narrow { max-width: 920px; }
.result { border-left: 5px solid var(--border-strong); }
.result.good { border-left-color: var(--good); }
.result.bad { border-left-color: var(--critical); }
.result.warn { border-left-color: var(--warning); }
.result.info { border-left-color: var(--accent); }
.result p { margin: 6px 0 0; font-size: 15px; }
.big { font-size: 24px; font-weight: 720; display: flex; align-items: center; gap: 10px; }
.result.good .big { color: var(--good-text); }
.result.bad .big { color: var(--critical-text); }
.icon { width: 34px; height: 34px; border-radius: 99px; display: grid; place-items: center; background: var(--neutral-soft); font-size: 18px; }
.result.good .icon { background: var(--good-soft); }
.result.bad .icon { background: var(--critical-soft); }
h2 { display: flex; align-items: center; gap: 10px; }
.n { width: 24px; height: 24px; border-radius: 99px; background: var(--accent-soft); color: var(--accent); font-size: 13px; font-weight: 700; display: grid; place-items: center; }
.box { background: var(--surface-2); padding: 10px 12px; border-radius: 8px; max-height: 360px; overflow: auto; margin-top: 6px; }
.answer { font-family: inherit; font-size: 14px; }
.check { display: flex; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--border); }
.check:last-child { border-bottom: none; }
.mark { flex: none; width: 24px; height: 24px; border-radius: 99px; display: grid; place-items: center; font-weight: 700; }
.check.ok .mark { background: var(--good-soft); color: var(--good-text); }
.check.no .mark { background: var(--critical-soft); color: var(--critical-text); }
.kv { display: grid; gap: 6px; }
.kv > div { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1px solid var(--border); padding-bottom: 5px; }
.kv span { color: var(--text-secondary); }
</style>
