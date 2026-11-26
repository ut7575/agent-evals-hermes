<script setup lang="ts">
import { useRouter } from 'vue-router';
import { api } from '../api';
import { usePolled } from '../composables';
import { ago, pp, seriesColor, usd } from '../format';
import StatusPill from '../components/StatusPill.vue';
import VerdictBadge from '../components/VerdictBadge.vue';

const router = useRouter();
const { data, error, loading } = usePolled(api.experiments, {
  shouldPoll: (xs) => xs.some((x) => x.status === 'running' || x.status === 'queued'),
  intervalMs: 4000,
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1>Experiments</h1>
        <p class="muted">Each experiment runs a task suite under two or more agent configurations and tells you which is better, and how sure we can be.</p>
      </div>
      <RouterLink to="/experiments/new" class="btn primary">+ New experiment</RouterLink>
    </div>
    <div v-if="error" class="alert error">{{ error }}</div>
    <div class="card" style="padding: 6px 8px">
      <div v-if="loading" class="empty">Loading…</div>
      <div v-else-if="!data?.length" class="empty">
        No experiments yet. <RouterLink to="/experiments/new">Create the first one</RouterLink>; the mock configs work without an API key.
      </div>
      <table v-else class="data">
        <thead>
          <tr>
            <th>Experiment</th>
            <th>Arms</th>
            <th>Status</th>
            <th>Progress</th>
            <th>Result (first candidate vs baseline)</th>
            <th class="num">Cost</th>
            <th>Created</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="x in data" :key="x.id" class="clickable" @click="router.push(`/experiments/${x.id}`)">
            <td>
              <strong>{{ x.name }}</strong>
              <div class="faint small">{{ x.suiteName }} · {{ x.repeats }}× repeats</div>
            </td>
            <td>
              <div v-for="(a, i) in x.arms" :key="a.id" class="row small">
                <span class="swatch" :style="{ background: seriesColor(i) }" />{{ a.label }}<span v-if="a.isBaseline" class="faint">(baseline)</span>
              </div>
            </td>
            <td><StatusPill :status="x.status" /></td>
            <td style="min-width: 140px">
              <div class="progress">
                <div :style="{ width: `${(100 * (x.progress.done - x.progress.errors)) / Math.max(1, x.progress.total)}%`, background: 'var(--series-1)' }" />
                <div :style="{ width: `${(100 * x.progress.errors) / Math.max(1, x.progress.total)}%`, background: 'var(--warning)' }" />
              </div>
              <div class="small faint tnum">{{ x.progress.done }}/{{ x.progress.total }} runs<span v-if="x.progress.errors"> · {{ x.progress.errors }} infra errors</span></div>
            </td>
            <td>
              <template v-if="x.headline">
                <VerdictBadge :verdict="x.headline.verdict" />
                <span class="tnum small" style="margin-left: 6px">{{ pp(x.headline.delta) }}</span>
              </template>
              <span v-else class="faint">—</span>
            </td>
            <td class="num">{{ usd(x.costUsd) }}</td>
            <td class="small muted">{{ ago(x.createdAt) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
