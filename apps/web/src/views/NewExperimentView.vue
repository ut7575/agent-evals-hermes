<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { AgentConfigDto, CostEstimate, CreateExperimentInput, SuiteDetail, SuiteSummary } from '@evals/shared';
import { api, ApiError } from '../api';
import { int, seriesColor, usd } from '../format';
import ConfigDiff from '../components/ConfigDiff.vue';

const router = useRouter();
const route = useRoute();
const suites = ref<SuiteSummary[]>([]);
const configs = ref<AgentConfigDto[]>([]);
const suite = ref<SuiteDetail | null>(null);

const name = ref('');
const suiteId = ref('');
const selected = ref<string[]>([]);
const baseline = ref('');
const repeats = ref(3);
const allTasks = ref(true);
const taskIds = ref<string[]>([]);
const notes = ref('');

const estimate = ref<CostEstimate | null>(null);
const error = ref<string | null>(null);
const errors = ref<string[]>([]);
const submitting = ref(false);

onMounted(async () => {
  [suites.value, configs.value] = await Promise.all([api.suites(), api.configs()]);
  suiteId.value = suites.value[0]?.id ?? '';
  const pre = String(route.query.configs ?? '').split(',').filter(Boolean);
  if (pre.length) selected.value = pre;
});

watch(suiteId, async (id) => {
  suite.value = id ? await api.suite(id) : null;
  taskIds.value = suite.value?.tasks.map((t) => t.id) ?? [];
});
watch(selected, (s) => {
  if (!s.includes(baseline.value)) baseline.value = s[0] ?? '';
});

/** Baseline first, then the candidates in selection order. */
const orderedIds = computed<string[]>(() => [baseline.value, ...selected.value.filter((c) => c !== baseline.value)].filter(Boolean));
const defaultName = computed<string>(() => {
  const labels = orderedIds.value.map((id: string) => configs.value.find((c) => c.id === id)?.name ?? id);
  return labels.length >= 2 ? `${labels.slice(1).join(' & ')} vs ${labels[0]}` : 'New experiment';
});
const input = computed<CreateExperimentInput>(() => ({
  name: name.value || defaultName.value,
  suiteId: suiteId.value,
  configIds: orderedIds.value,
  baselineConfigId: baseline.value || undefined,
  repeats: repeats.value,
  taskIds: allTasks.value ? undefined : taskIds.value,
  notes: notes.value || undefined,
}));
const valid = computed(() => orderedIds.value.length >= 2 && !!suiteId.value && (allTasks.value || taskIds.value.length > 0));
const arms = computed(() =>
  orderedIds.value
    .map((id: string) => ({ label: configs.value.find((c) => c.id === id)?.name ?? id, config: configs.value.find((c) => c.id === id)! }))
    .filter((a) => a.config),
);

let timer: ReturnType<typeof setTimeout> | undefined;
watch(
  input,
  () => {
    clearTimeout(timer);
    estimate.value = null;
    if (!valid.value) return;
    timer = setTimeout(async () => {
      try {
        estimate.value = await api.estimate(input.value);
      } catch {
        estimate.value = null;
      }
    }, 300);
  },
  { deep: true },
);

function toggle(id: string) {
  selected.value = selected.value.includes(id) ? selected.value.filter((x) => x !== id) : [...selected.value, id];
}

async function submit() {
  submitting.value = true;
  error.value = null;
  errors.value = [];
  try {
    const { id } = await api.createExperiment(input.value);
    await router.push(`/experiments/${id}`);
  } catch (e) {
    error.value = (e as Error).message;
    errors.value = e instanceof ApiError ? e.details : [];
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="page">
    <div class="crumbs"><RouterLink to="/experiments">Experiments</RouterLink> /</div>
    <div class="page-head"><h1>New experiment</h1></div>

    <div class="grid" style="grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); align-items: start">
      <div class="stack">
        <div class="card">
          <h2>1 · Tasks</h2>
          <label class="field">
            <span>Task suite</span>
            <select v-model="suiteId">
              <option v-for="s in suites" :key="s.id" :value="s.id">{{ s.name }} ({{ s.taskCount }} tasks)</option>
            </select>
          </label>
          <p v-if="suite" class="small muted" style="margin-top: -6px">{{ suite.description }}</p>
          <label class="row small"><input v-model="allTasks" type="checkbox" /> Run all tasks</label>
          <div v-if="!allTasks && suite" class="tasklist">
            <label v-for="t in suite.tasks" :key="t.id" class="row small">
              <input v-model="taskIds" type="checkbox" :value="t.id" /> {{ t.title }} <span class="tag">{{ t.category }}</span>
            </label>
          </div>
        </div>

        <div class="card">
          <h2>2 · Configurations to compare</h2>
          <p class="small muted" style="margin-top: -6px">Pick two or more. Change one thing at a time when you can, so a difference has one explanation.</p>
          <div class="configs">
            <label v-for="c in configs" :key="c.id" class="cfg" :class="{ on: selected.includes(c.id) }">
              <input type="checkbox" :checked="selected.includes(c.id)" @change="toggle(c.id)" />
              <div>
                <strong>{{ c.name }}</strong>
                <div class="faint small mono">{{ c.model }}</div>
                <div class="small muted">{{ c.description }}</div>
              </div>
              <label v-if="selected.includes(c.id)" class="row small base" @click.stop>
                <input v-model="baseline" type="radio" :value="c.id" /> baseline
              </label>
            </label>
          </div>
        </div>

        <div v-if="arms.length >= 2" class="card">
          <h2>What differs between the arms</h2>
          <ConfigDiff :configs="arms" />
        </div>
      </div>

      <div class="stack" style="position: sticky; top: 20px">
        <div class="card">
          <h2>3 · Design</h2>
          <label class="field">
            <span>Repeats per task and config</span>
            <input v-model.number="repeats" type="number" min="1" max="20" />
            <small class="faint">Agents are stochastic. 3+ repeats separate real differences from run-to-run noise and expose flaky tasks.</small>
          </label>
          <label class="field">
            <span>Name</span>
            <input v-model="name" type="text" :placeholder="defaultName" />
          </label>
          <label class="field">
            <span>Notes / hypothesis</span>
            <textarea v-model="notes" rows="3" placeholder="e.g. Adding the company skills should fix the pricing and incident tasks without hurting the rest." />
          </label>
        </div>

        <div class="card">
          <h2>Plan &amp; cost</h2>
          <template v-if="estimate">
            <div class="row" style="justify-content: space-between">
              <span class="muted">Runs</span><strong class="tnum">{{ int(estimate.runs) }}</strong>
            </div>
            <div v-for="(p, i) in estimate.perArm" :key="p.configId" class="row small" style="justify-content: space-between">
              <span class="row"><span class="swatch" :style="{ background: seriesColor(i) }" />{{ p.configId }}</span>
              <span class="tnum">{{ p.runs }} runs · {{ usd(p.estUsd) }}</span>
            </div>
            <div class="row" style="justify-content: space-between; margin-top: 8px">
              <span class="muted">Estimated total</span><strong class="tnum">{{ usd(estimate.totalUsd) }}</strong>
            </div>
            <p class="small faint">{{ estimate.assumptions }}</p>
            <div v-if="!estimate.withinBudget" class="alert error small">Over the ${{ estimate.budgetUsd }} experiment budget (EXPERIMENT_BUDGET_USD).</div>
          </template>
          <p v-else class="small faint">Select a suite and at least two configs to see the plan.</p>
          <div v-if="error" class="alert error small" style="margin: 10px 0">
            {{ error }}
            <ul v-if="errors.length"><li v-for="e in errors" :key="e">{{ e }}</li></ul>
          </div>
          <button class="btn primary" style="width: 100%; justify-content: center; margin-top: 8px" :disabled="!valid || submitting || (estimate !== null && !estimate.withinBudget)" @click="submit">
            {{ submitting ? 'Starting…' : 'Start experiment' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.configs { display: grid; gap: 8px; }
.cfg { display: grid; grid-template-columns: auto 1fr auto; gap: 10px; align-items: start; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; cursor: pointer; }
.cfg.on { border-color: var(--accent); background: var(--accent-soft); }
.base { white-space: nowrap; }
.tasklist { display: grid; gap: 4px; margin-top: 8px; max-height: 260px; overflow: auto; }
</style>
