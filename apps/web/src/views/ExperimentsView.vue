<script setup lang="ts">
import { useRouter } from 'vue-router';
import type { ExperimentSummary } from '@evals/shared';
import { api } from '../api';
import { usePolled } from '../composables';
import { ago } from '../format';
import { points, verdictHeadline } from '../plain';

const router = useRouter();
const { data, error, loading } = usePolled(api.experiments, {
  shouldPoll: (xs) => xs.some((x) => x.status === 'running' || x.status === 'queued'),
  intervalMs: 4000,
});

const oldArm = (x: ExperimentSummary) => x.arms.find((a) => a.isBaseline) ?? x.arms[0];
const newArms = (x: ExperimentSummary) => x.arms.filter((a) => a.id !== oldArm(x)?.id);
const isLive = (x: ExperimentSummary) => x.status === 'running' || x.status === 'queued';
</script>

<template>
  <div class="page">
    <section class="hero card">
      <div>
        <h1>Did your change make the agent better?</h1>
        <p class="lead">
          You changed something in your AI agent: its AI model, its skills, its memory or its tools.
          This platform proves whether the <strong>new version</strong> really does better than the <strong>old version</strong>,
          and tells you how sure you can be.
        </p>
        <ol class="steps">
          <li><span>1</span><div><strong>Pick two versions</strong><br /><span class="muted small">the old one and the new one</span></div></li>
          <li><span>2</span><div><strong>Both try the same tasks</strong><br /><span class="muted small">each answer is checked automatically</span></div></li>
          <li><span>3</span><div><strong>Get a clear answer</strong><br /><span class="muted small">better, worse, or no clear winner yet</span></div></li>
        </ol>
        <p class="small faint" style="margin: 14px 0 0">
          Hermes is the engine that runs the AI agent. This platform runs the experiment around it.
        </p>
      </div>
      <RouterLink to="/experiments/new" class="btn primary big">Start a new experiment →</RouterLink>
    </section>

    <h2 style="margin-top: 28px">Recent experiments</h2>
    <div v-if="error" class="alert error">{{ error }}</div>
    <div class="card" style="padding: 4px 8px">
      <div v-if="loading" class="empty">Loading…</div>
      <div v-else-if="!data?.length" class="empty">
        No experiments yet. <RouterLink to="/experiments/new">Start the first one</RouterLink>.
        The "Mock" versions run offline, with no AI key needed.
      </div>
      <table v-else class="data">
        <thead>
          <tr>
            <th>Experiment</th>
            <th>Old version → New version</th>
            <th>Result</th>
            <th>Date</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="x in data" :key="x.id" class="clickable" @click="router.push(`/experiments/${x.id}`)">
            <td><strong>{{ x.name }}</strong></td>
            <td class="small">
              <span class="muted">{{ oldArm(x)?.label }}</span>
              <span class="arrow">→</span>
              <span>{{ newArms(x).map((a) => a.label).join(', ') }}</span>
            </td>
            <td style="white-space: nowrap">
              <template v-if="isLive(x)">
                <span class="pill info">◌ Running · {{ x.progress.done }} of {{ x.progress.total }} done</span>
              </template>
              <template v-else-if="x.headline">
                <span class="pill" :class="verdictHeadline(x.headline.verdict, 'New version', x.headline.delta).tone">
                  {{ verdictHeadline(x.headline.verdict, 'New version', x.headline.delta).icon }}
                  {{ verdictHeadline(x.headline.verdict, 'New version', x.headline.delta).text }}
                </span>
                <span v-if="verdictHeadline(x.headline.verdict, 'New version', x.headline.delta).early" class="small faint" style="margin-left: 6px">early result</span>
                <span v-if="!verdictHeadline(x.headline.verdict, 'New version', x.headline.delta).early" class="small muted tnum" style="margin-left: 6px">{{ points(x.headline.delta) }}</span>
              </template>
              <span v-else-if="x.status === 'cancelled'" class="pill">Stopped</span>
              <span v-else class="faint">—</span>
            </td>
            <td class="small muted">{{ ago(x.createdAt) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<style scoped>
.hero { display: flex; justify-content: space-between; align-items: center; gap: 24px; padding: 26px 28px; }
.hero h1 { font-size: 26px; }
.lead { font-size: 15px; max-width: 720px; margin: 8px 0 18px; color: var(--text-secondary); }
.steps { list-style: none; padding: 0; margin: 0; display: flex; gap: 28px; flex-wrap: wrap; }
.steps li { display: flex; gap: 10px; align-items: flex-start; }
.steps li > span { flex: none; width: 26px; height: 26px; border-radius: 99px; background: var(--accent-soft); color: var(--accent); font-weight: 700; display: grid; place-items: center; }
.big { padding: 12px 20px; font-size: 15px; white-space: nowrap; }
.arrow { margin: 0 6px; color: var(--text-tertiary); }
.pill.neutral { background: var(--neutral-soft); }
@media (max-width: 800px) { .hero { flex-direction: column; align-items: flex-start; } }
</style>
