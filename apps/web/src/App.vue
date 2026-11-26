<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { api, type Health } from './api';

const health = ref<Health | null>(null);
onMounted(async () => {
  try {
    health.value = await api.health();
  } catch {
    health.value = null;
  }
});
</script>

<template>
  <div class="shell">
    <aside class="nav">
      <RouterLink to="/experiments" class="brand">
        <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
          <rect width="32" height="32" rx="7" fill="var(--series-1)" />
          <path d="M8 20l5-6 4 4 7-9" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <span>Agent Evals</span>
      </RouterLink>
      <nav>
        <RouterLink to="/experiments">Experiments</RouterLink>
        <RouterLink to="/suites">Task suites</RouterLink>
        <RouterLink to="/configs">Agent configs</RouterLink>
      </nav>
      <div class="spacer" />
      <div class="sys small" v-if="health">
        <div class="row">
          <span class="dot" :class="health.db ? 'ok' : 'bad'" />Database
        </div>
        <div class="row" :title="health.hermes.version ?? 'not found'">
          <span class="dot" :class="health.hermes.available ? 'ok' : 'bad'" />Hermes Agent
        </div>
        <div class="row">
          <span class="dot" :class="health.openrouterKeyConfigured ? 'ok' : 'warn'" />OpenRouter key
        </div>
        <div class="faint" style="margin-top: 6px">
          {{ health.runner.active }}/{{ health.runner.concurrency }} agents running
        </div>
      </div>
      <a class="small faint" href="/api/metrics" target="_blank">Prometheus metrics ↗</a>
    </aside>
    <main>
      <div v-if="health && !health.openrouterKeyConfigured" class="banner small">
        No <code>OPENROUTER_API_KEY</code> set: real Hermes runs will fail fast as infrastructure errors.
        Mock configs and committed results still work.
      </div>
      <RouterView />
    </main>
  </div>
</template>

<style scoped>
.shell { display: grid; grid-template-columns: 220px 1fr; min-height: 100vh; }
.nav { position: sticky; top: 0; height: 100vh; display: flex; flex-direction: column; gap: 6px; padding: 20px 14px; border-right: 1px solid var(--border); background: var(--surface-1); }
.brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; color: var(--text-primary); padding: 0 8px 18px; }
.brand:hover { text-decoration: none; }
nav { display: flex; flex-direction: column; gap: 2px; }
nav a { padding: 8px 10px; border-radius: 8px; color: var(--text-secondary); font-weight: 550; }
nav a:hover { background: var(--surface-2); text-decoration: none; color: var(--text-primary); }
nav a.router-link-active { background: var(--accent-soft); color: var(--accent); }
.sys { padding: 12px 10px; border-top: 1px solid var(--border); color: var(--text-secondary); display: flex; flex-direction: column; gap: 3px; }
.dot { width: 8px; height: 8px; border-radius: 99px; display: inline-block; }
.dot.ok { background: var(--good); }
.dot.bad { background: var(--critical); }
.dot.warn { background: var(--warning); }
.banner { background: var(--warning-soft); padding: 8px 32px; border-bottom: 1px solid var(--border); }
main { min-width: 0; }
@media (max-width: 800px) { .shell { grid-template-columns: 1fr; } .nav { position: static; height: auto; } }
</style>
