<script setup lang="ts">
import { computed, ref } from 'vue';
import { api } from '../api';
import { usePolled } from '../composables';

const props = defineProps<{ id: string }>();
const { data: suite, error } = usePolled(() => api.suite(props.id));
const openId = ref<string | null>(null);
const byCategory = computed(() => {
  const m = new Map<string, NonNullable<typeof suite.value>['tasks']>();
  for (const t of suite.value?.tasks ?? []) m.set(t.category, [...(m.get(t.category) ?? []), t]);
  return [...m.entries()];
});
const graderLabel = (g: Record<string, unknown>) => String(g.name ?? g.type);
</script>

<template>
  <div class="page">
    <div class="crumbs"><RouterLink to="/suites">Task suites</RouterLink> /</div>
    <div v-if="error" class="alert error">{{ error }}</div>
    <template v-if="suite">
      <div class="page-head">
        <div>
          <h1>{{ suite.name }}</h1>
          <p class="muted">{{ suite.description }}</p>
          <p class="small faint">id <code>{{ suite.id }}</code> · version {{ suite.version }} · content hash <code>{{ suite.contentHash }}</code></p>
        </div>
      </div>
      <div v-for="[cat, tasks] in byCategory" :key="cat" class="card">
        <h3>{{ cat }}</h3>
        <div v-for="t in tasks" :key="t.id" class="task">
          <div class="row clickable" @click="openId = openId === t.id ? null : t.id">
            <strong>{{ t.title }}</strong>
            <span class="faint mono small">{{ t.id }}</span>
            <span class="spacer" />
            <span v-for="g in t.graders" :key="graderLabel(g)" class="tag">{{ g.type }}</span>
            <span class="faint small">{{ openId === t.id ? '▾' : '▸' }}</span>
          </div>
          <p v-if="t.rationale" class="small muted" style="margin: 4px 0 0">{{ t.rationale }}</p>
          <div v-if="openId === t.id" class="detail">
            <h3>Prompt</h3>
            <pre class="box">{{ t.prompt }}</pre>
            <template v-if="t.fixtures.length">
              <h3>Fixtures (copied into the agent's workspace)</h3>
              <ul class="small"><li v-for="f in t.fixtures" :key="f.path"><code>{{ f.path }}</code><span v-if="f.from" class="faint"> ← {{ f.from }}</span></li></ul>
            </template>
            <h3>Scoring <span class="faint">· pass when weighted score ≥ {{ t.passThreshold * 100 }}% and every required grader passes</span></h3>
            <table class="data small">
              <thead><tr><th>Grader</th><th>Type</th><th class="num">Weight</th><th>Required</th><th>Spec</th></tr></thead>
              <tbody>
                <tr v-for="(g, i) in t.graders" :key="i">
                  <td>{{ graderLabel(g) }}</td>
                  <td><span class="tag">{{ g.type }}</span></td>
                  <td class="num">{{ g.weight }}</td>
                  <td>{{ g.required ? 'yes' : '' }}</td>
                  <td><pre class="mono">{{ JSON.stringify(Object.fromEntries(Object.entries(g).filter(([k]) => !['type', 'name', 'weight', 'required'].includes(k))), null, 1) }}</pre></td>
                </tr>
              </tbody>
            </table>
            <p class="small faint">Limits: {{ t.maxTurns }} agent turns, {{ t.timeoutSec }} s.</p>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.task { padding: 10px 0; border-bottom: 1px solid var(--border); }
.task:last-child { border-bottom: none; }
.clickable { cursor: pointer; }
.detail { margin-top: 10px; padding: 12px; background: var(--surface-0); border-radius: 8px; }
.detail h3 { margin-top: 12px; }
.box { background: var(--surface-1); border: 1px solid var(--border); padding: 10px; border-radius: 8px; }
</style>
