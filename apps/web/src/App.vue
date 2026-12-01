<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { api, type Health } from './api';

const route = useRoute();
const section = computed(() => (route.path.startsWith('/suites') ? 'suites' : route.path.startsWith('/configs') ? 'configs' : 'experiments'));

const health = ref<Health | null>(null);
const healthFailed = ref(false);
onMounted(async () => {
  try {
    health.value = await api.health();
  } catch {
    healthFailed.value = true;
  }
});

/** One plain status light instead of a list of subsystems. */
const status = computed(() => {
  const h = health.value;
  if (healthFailed.value) return { cls: 'bad', text: 'Server not reachable', detail: 'The app server did not answer.' };
  if (!h) return null;
  const problems: string[] = [];
  if (!h.db) problems.push('database is down');
  if (!h.hermes.available) problems.push('Hermes agent engine not found');
  if (problems.length) return { cls: 'bad', text: 'Not ready', detail: problems.join(' · ') };
  if (!h.openrouterKeyConfigured) return { cls: 'warn', text: 'No AI key', detail: 'Only the offline demo versions can run.' };
  return {
    cls: 'ok',
    text: 'Ready',
    detail: `Database OK · Hermes engine ${h.hermes.version ?? ''} · AI key set · ${h.runner.active} of ${h.runner.concurrency} agents busy`,
  };
});
</script>

<template>
  <header class="top">
    <div class="inner">
      <RouterLink to="/experiments" class="brand">
        <svg viewBox="0 0 32 32" width="24" height="24" aria-hidden="true">
          <rect width="32" height="32" rx="7" fill="var(--series-1)" />
          <path d="M8 20l5-6 4 4 7-9" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <span>Agent Evals <span class="faint sub">for Hermes agents</span></span>
      </RouterLink>
      <nav>
        <RouterLink to="/experiments" :class="{ on: section === 'experiments' }">Experiments</RouterLink>
        <RouterLink to="/suites" :class="{ on: section === 'suites' }">Tasks</RouterLink>
        <RouterLink to="/configs" :class="{ on: section === 'configs' }">Agent versions</RouterLink>
      </nav>
      <span class="spacer" />
      <span v-if="status" class="status small" :title="status.detail"><span class="dot" :class="status.cls" />{{ status.text }}</span>
      <RouterLink to="/experiments/new" class="btn primary">+ New experiment</RouterLink>
    </div>
  </header>
  <div v-if="health && !health.openrouterKeyConfigured" class="banner small">
    No AI key is set, so real agents cannot run yet. The offline demo versions ("Mock …") still work.
  </div>
  <main><RouterView /></main>
</template>

<style scoped>
.top { position: sticky; top: 0; z-index: 20; background: var(--surface-1); border-bottom: 1px solid var(--border); }
.inner { max-width: 1180px; margin: 0 auto; padding: 10px 32px; display: flex; align-items: center; gap: 22px; flex-wrap: wrap; }
.brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; color: var(--text-primary); }
.brand:hover { text-decoration: none; }
.sub { font-weight: 500; font-size: 12.5px; margin-left: 4px; }
nav { display: flex; gap: 2px; }
nav a { padding: 6px 12px; border-radius: 8px; color: var(--text-secondary); font-weight: 550; }
nav a:hover { background: var(--surface-2); text-decoration: none; color: var(--text-primary); }
nav a.on { background: var(--accent-soft); color: var(--accent); }
.status { display: inline-flex; align-items: center; gap: 6px; color: var(--text-secondary); cursor: help; }
.dot { width: 9px; height: 9px; border-radius: 99px; display: inline-block; }
.dot.ok { background: var(--good); }
.dot.bad { background: var(--critical); }
.dot.warn { background: var(--warning); }
.banner { background: var(--warning-soft); padding: 8px 32px; border-bottom: 1px solid var(--border); text-align: center; }
</style>
