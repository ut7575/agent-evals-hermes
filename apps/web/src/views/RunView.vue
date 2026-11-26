<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { RunDetail } from '@evals/shared';
import { api } from '../api';
import { int, ms, pct, usd } from '../format';
import StatusPill from '../components/StatusPill.vue';
import TraceView from '../components/TraceView.vue';

const props = defineProps<{ id: string }>();
const run = ref<RunDetail | null>(null);
const error = ref<string | null>(null);
const tab = ref<'trace' | 'files' | 'task'>('trace');
let timer: ReturnType<typeof setTimeout> | undefined;

async function load() {
  clearTimeout(timer);
  try {
    run.value = await api.run(props.id);
    error.value = null;
    if (run.value.status === 'running' || run.value.status === 'queued') timer = setTimeout(load, 2500);
  } catch (e) {
    error.value = (e as Error).message;
  }
}
watch(() => props.id, load, { immediate: true });

const failedGraders = computed(() => run.value?.graders.filter((g) => !g.passed) ?? []);
const why = computed(() => {
  const r = run.value;
  if (!r) return '';
  if (r.status === 'error') return `Not scored: infrastructure error (${r.errorMessage ?? 'unknown'}). Excluded from the statistics.`;
  if (r.status === 'cancelled') return 'Cancelled before it finished.';
  if (r.status === 'queued' || r.status === 'running') return 'In progress…';
  if (r.passed) return `Passed: all required graders passed and the weighted score ${pct(r.score)} met the ${pct(r.task.passThreshold)} threshold.`;
  const req = failedGraders.value.filter((g) => g.required);
  const lead = r.errorKind === 'timeout' ? `Timed out after ${r.task.timeoutSec}s. ` : '';
  if (req.length) return `${lead}Failed because required grader “${req[0].name}” failed: ${req[0].reason}`;
  if (failedGraders.value.length) return `${lead}Failed: weighted score ${pct(r.score)} is below the ${pct(r.task.passThreshold)} threshold. “${failedGraders.value[0].name}”: ${failedGraders.value[0].reason}`;
  return `${lead}Failed.`;
});
const [changedFiles, otherFiles] = [
  computed(() => run.value?.workspaceFiles.filter((f) => f.changed) ?? []),
  computed(() => run.value?.workspaceFiles.filter((f) => !f.changed) ?? []),
];
</script>

<template>
  <div class="page">
    <div v-if="error" class="alert error">{{ error }}</div>
    <template v-if="run">
      <div class="crumbs">
        <RouterLink to="/experiments">Experiments</RouterLink> /
        <RouterLink :to="`/experiments/${run.experimentId}`">experiment</RouterLink> / run
      </div>
      <div class="page-head">
        <div>
          <div class="row"><h1>{{ run.taskTitle }}</h1><StatusPill :status="run.status" :error-kind="run.errorKind" /></div>
          <p class="muted small">
            <strong>{{ run.armLabel }}</strong> · <span class="mono">{{ run.model }}</span> · repeat #{{ run.repeatIndex + 1 }}
            <template v-if="run.attempt > 1"> · attempt {{ run.attempt }} (earlier attempts hit infra errors)</template>
          </p>
        </div>
      </div>

      <div class="card why" :class="run.passed ? 'ok' : run.status === 'failed' ? 'bad' : ''">
        <h3>Why this result</h3>
        <p style="margin: 0">{{ why }}</p>
      </div>

      <div class="grid" style="grid-template-columns: minmax(0, 1fr) 340px; align-items: start; margin-top: 16px">
        <div class="stack">
          <div class="card">
            <h2>Grading <span class="faint small" v-if="run.score !== null">· score {{ pct(run.score) }} (pass ≥ {{ pct(run.task.passThreshold) }})</span></h2>
            <div v-if="!run.graders.length" class="faint small">No grader results{{ run.status === 'error' ? ' (run not scored)' : '' }}.</div>
            <div v-for="g in run.graders" :key="g.id" class="grader" :class="g.passed ? 'ok' : 'bad'">
              <div class="row">
                <span class="pill" :class="g.passed ? 'good' : 'bad'">{{ g.passed ? '✓ pass' : '✕ fail' }}</span>
                <strong>{{ g.name }}</strong>
                <span class="tag">{{ g.type }}</span>
                <span v-if="g.required" class="tag">required</span>
                <span class="spacer" />
                <span class="small faint tnum">score {{ pct(g.score) }} · weight {{ g.weight }}</span>
              </div>
              <p class="small" style="margin: 6px 0 0">{{ g.reason }}</p>
              <details v-if="g.details && Object.keys(g.details).length" class="small">
                <summary class="muted">Evidence</summary>
                <pre class="evidence">{{ typeof g.details.output === 'string' ? g.details.output : JSON.stringify(g.details, null, 2) }}</pre>
              </details>
            </div>
          </div>

          <div class="card">
            <div class="row tabs">
              <button :class="{ on: tab === 'trace' }" @click="tab = 'trace'">Trace ({{ run.toolCalls }} tool calls)</button>
              <button :class="{ on: tab === 'files' }" @click="tab = 'files'">Workspace files ({{ changedFiles.length }} changed)</button>
              <button :class="{ on: tab === 'task' }" @click="tab = 'task'">Task &amp; prompt</button>
            </div>
            <TraceView v-if="tab === 'trace'" :events="run.events" />
            <div v-else-if="tab === 'files'">
              <p v-if="!run.workspaceFiles.length" class="faint small">No files captured.</p>
              <details v-for="f in [...changedFiles, ...otherFiles]" :key="f.path" :open="f.changed && changedFiles.length <= 3">
                <summary class="row small">
                  <span class="mono">{{ f.path }}</span>
                  <span v-if="f.changed" class="pill info">created / modified by agent</span>
                  <span v-else class="faint">unchanged fixture</span>
                  <span class="faint">{{ int(f.size) }} B</span>
                </summary>
                <pre class="evidence">{{ f.content ?? '(binary file)' }}</pre>
              </details>
            </div>
            <div v-else>
              <h3>Prompt sent to the agent</h3>
              <pre class="evidence">{{ run.prompt }}</pre>
              <template v-if="run.task.rationale">
                <h3 style="margin-top: 14px">Why this task exists</h3>
                <p class="small">{{ run.task.rationale }}</p>
              </template>
              <h3 style="margin-top: 14px">Graders</h3>
              <pre class="evidence">{{ JSON.stringify(run.task.graders, null, 2) }}</pre>
            </div>
          </div>
        </div>

        <div class="stack">
          <div class="card">
            <h2>Final answer</h2>
            <pre class="answer">{{ run.finalText || '(empty)' }}</pre>
          </div>
          <div class="card kv small">
            <div><span>Duration</span><strong>{{ ms(run.durationMs) }}</strong></div>
            <div><span>Tokens in / out</span><strong>{{ int(run.inputTokens) }} / {{ int(run.outputTokens) }}</strong></div>
            <div><span>Cost (agent + judge)</span><strong>{{ usd(run.costUsd) }}</strong></div>
            <div><span>Tool calls</span><strong>{{ run.toolCalls }}</strong></div>
            <div><span>Exit code</span><strong>{{ run.exitCode ?? '—' }}</strong></div>
            <div><span>Toolsets</span><strong>{{ run.config.toolsets.join(', ') }}</strong></div>
            <div><span>Skills</span><strong>{{ run.config.skills.join(', ') || '—' }}</strong></div>
            <div><span>Memory</span><strong>{{ run.config.memory.enabled ? 'on' : 'off' }}</strong></div>
            <div v-if="run.errorMessage"><span>Error</span><strong class="err">{{ run.errorMessage }}</strong></div>
          </div>
          <div class="card">
            <h2>Same task, other runs</h2>
            <table class="data small">
              <tbody>
                <tr v-for="s in run.siblings" :key="s.id" class="clickable" @click="$router.push(`/runs/${s.id}`)">
                  <td>{{ s.armLabel }}<div class="faint">repeat #{{ s.repeatIndex + 1 }}</div></td>
                  <td><StatusPill :status="s.status" :error-kind="s.errorKind" /></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.why { border-left: 4px solid var(--border-strong); }
.why.ok { border-left-color: var(--good); }
.why.bad { border-left-color: var(--critical); }
.grader { padding: 10px 0; border-bottom: 1px solid var(--border); }
.grader:last-child { border-bottom: none; }
.evidence, .answer { background: var(--surface-2); padding: 10px; border-radius: 8px; max-height: 420px; overflow: auto; margin-top: 6px; }
.answer { font-family: inherit; font-size: 13.5px; }
.kv { display: grid; gap: 6px; }
.kv > div { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1px solid var(--border); padding-bottom: 5px; }
.kv > div:last-child { border-bottom: none; }
.kv span { color: var(--text-secondary); }
.err { color: var(--critical-text); font-weight: 500; text-align: right; word-break: break-word; }
.tabs { border-bottom: 1px solid var(--border); margin: -6px 0 12px; gap: 0; }
.tabs button { background: none; border: none; padding: 8px 12px; font: inherit; font-weight: 550; color: var(--text-secondary); cursor: pointer; border-bottom: 2px solid transparent; }
.tabs button.on { color: var(--accent); border-bottom-color: var(--accent); }
details summary.row { display: flex; }
</style>
