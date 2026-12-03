<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { AgentConfigDto, CostEstimate, CreateExperimentInput, SuiteDetail, SuiteSummary } from '@evals/shared';
import { api, ApiError } from '../api';
import { int, usd } from '../format';
import { CATEGORY_LABEL, configChanges, TASK_GROUPS } from '../plain';

const router = useRouter();
const route = useRoute();
const suites = ref<SuiteSummary[]>([]);
const configs = ref<AgentConfigDto[]>([]);
const suite = ref<SuiteDetail | null>(null);

const oldId = ref('');
const newId = ref('');
const suiteId = ref('');
const allTasks = ref(true);
const taskIds = ref<string[]>([]);
const repeats = ref(3);
const name = ref('');
const notes = ref('');

const estimate = ref<CostEstimate | null>(null);
const error = ref<string | null>(null);
const errors = ref<string[]>([]);
const submitting = ref(false);

onMounted(async () => {
  [suites.value, configs.value] = await Promise.all([api.suites(), api.configs()]);
  suiteId.value = suites.value[0]?.id ?? '';
  const pre = String(route.query.configs ?? '').split(',').filter(Boolean);
  if (pre[0]) oldId.value = pre[0];
  if (pre[1]) newId.value = pre[1];
});

watch(suiteId, async (id) => {
  suite.value = id ? await api.suite(id) : null;
  taskIds.value = suite.value?.tasks.map((t) => t.id) ?? [];
});

const byId = (id: string) => configs.value.find((c) => c.id === id);
const oldC = computed(() => byId(oldId.value));
const newC = computed(() => byId(newId.value));
const changes = computed(() => (oldC.value && newC.value ? configChanges(oldC.value, newC.value) : []));
const optionLabel = (c: AgentConfigDto) => (c.provider === 'mock' ? `${c.name} (offline demo)` : c.name);

const defaultName = computed(() => (oldC.value && newC.value ? `${newC.value.name} vs ${oldC.value.name}` : 'New experiment'));
/** Tasks grouped by purpose (same groups as the Tasks page), for quick selection. */
const taskGroups = computed(() => {
  const tasks = suite.value?.tasks ?? [];
  const known = new Set(TASK_GROUPS.flatMap((g) => g.categories ?? []));
  return TASK_GROUPS.map((g) => {
    const ts = tasks.filter((t) => (g.categories ? g.categories.includes(t.category) : !known.has(t.category)));
    return { ...g, tasks: ts, ids: ts.map((t) => t.id) };
  }).filter((g) => g.tasks.length);
});
const groupState = (ids: string[]) => {
  const on = ids.filter((id) => taskIds.value.includes(id)).length;
  return on === 0 ? 'none' : on === ids.length ? 'all' : 'some';
};
function toggleGroup(ids: string[]) {
  taskIds.value =
    groupState(ids) === 'all' ? taskIds.value.filter((id) => !ids.includes(id)) : [...new Set([...taskIds.value, ...ids])];
}
const selectAll = () => (taskIds.value = suite.value?.tasks.map((t) => t.id) ?? []);
const clearAll = () => (taskIds.value = []);

const taskCount = computed(() => (allTasks.value ? (suite.value?.tasks.length ?? 0) : taskIds.value.length));
const input = computed<CreateExperimentInput>(() => ({
  name: name.value || defaultName.value,
  suiteId: suiteId.value,
  configIds: [oldId.value, newId.value],
  baselineConfigId: oldId.value || undefined,
  repeats: repeats.value,
  taskIds: allTasks.value ? undefined : taskIds.value,
  notes: notes.value || undefined,
}));
const valid = computed(() => !!oldId.value && !!newId.value && oldId.value !== newId.value && !!suiteId.value && taskCount.value > 0);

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

const REPEAT_CHOICES = [
  { n: 1, label: 'Once', hint: 'Quick check. Cheapest, least sure.' },
  { n: 3, label: '3 times', hint: 'Recommended. AI answers vary from run to run.' },
  { n: 5, label: '5 times', hint: 'Most sure. Slower and costs more.' },
];
</script>

<template>
  <div class="page narrow">
    <div class="crumbs"><RouterLink to="/experiments">Experiments</RouterLink> /</div>
    <h1>New experiment</h1>
    <p class="muted" style="margin: 4px 0 20px">Answer four questions. Both versions will try the same tasks, and you will get a clear answer.</p>

    <div class="card step">
      <div class="num">1</div>
      <div class="body">
        <h2>Which is the <span class="old">old version</span>?</h2>
        <p class="hint">The agent you have today. Everything is compared against it.</p>
        <select v-model="oldId">
          <option value="" disabled>Choose a version…</option>
          <option v-for="c in configs" :key="c.id" :value="c.id">{{ optionLabel(c) }}</option>
        </select>
        <p v-if="oldC" class="small muted desc">{{ oldC.description }}</p>
      </div>
    </div>

    <div class="card step">
      <div class="num">2</div>
      <div class="body">
        <h2>Which is the <span class="new">new version</span>?</h2>
        <p class="hint">The same agent with your change.</p>
        <select v-model="newId">
          <option value="" disabled>Choose a version…</option>
          <option v-for="c in configs" :key="c.id" :value="c.id" :disabled="c.id === oldId">{{ optionLabel(c) }}</option>
        </select>
        <p v-if="newC" class="small muted desc">{{ newC.description }}</p>

        <div v-if="oldC && newC" class="changes">
          <strong>What you changed</strong>
          <p v-if="!changes.length" class="small" style="margin: 6px 0 0">These two versions are set up the same way. Pick a different new version.</p>
          <ul v-else>
            <li v-for="c in changes" :key="c.what">
              <span class="muted">{{ c.what }}:</span> <s class="faint">{{ c.from }}</s> → <strong>{{ c.to }}</strong>
            </li>
          </ul>
          <p v-if="changes.length > 1" class="small warn-text">
            You changed {{ changes.length }} things at once. If the result changes, you won't know which change caused it.
          </p>
        </div>
        <p class="small faint" style="margin: 10px 0 0">Need another version? <RouterLink to="/configs">Create one under Agent versions</RouterLink>.</p>
      </div>
    </div>

    <div class="card step">
      <div class="num">3</div>
      <div class="body">
        <h2>Which tasks should they try?</h2>
        <p class="hint">Both versions get exactly the same tasks. Each answer is checked automatically.</p>
        <select v-model="suiteId">
          <option v-for="s in suites" :key="s.id" :value="s.id">{{ s.name }} ({{ s.taskCount }} tasks)</option>
        </select>
        <p v-if="suite" class="small muted desc">{{ suite.description }}</p>
        <label class="row small" style="margin-top: 8px"><input v-model="allTasks" type="checkbox" /> Use all tasks</label>
        <div v-if="!allTasks && suite" class="picker">
          <div class="pick-bar small">
            <strong class="tnum">{{ taskIds.length }} of {{ suite.tasks.length }} selected</strong>
            <span class="spacer" />
            <button type="button" class="btn sm" :disabled="taskIds.length === suite.tasks.length" @click="selectAll">Select all</button>
            <button type="button" class="btn sm" :disabled="!taskIds.length" @click="clearAll">Clear all</button>
          </div>
          <div class="tasklist">
            <div v-for="g in taskGroups" :key="g.key" class="pick-group">
              <label class="row small group-head">
                <input
                  type="checkbox"
                  :checked="groupState(g.ids) === 'all'"
                  :indeterminate="groupState(g.ids) === 'some'"
                  @change="toggleGroup(g.ids)"
                />
                <strong>{{ g.title }}</strong> <span class="faint">({{ g.ids.length }})</span>
              </label>
              <label v-for="t in g.tasks" :key="t.id" class="row small task-row">
                <input v-model="taskIds" type="checkbox" :value="t.id" /> {{ t.title }}
                <span v-if="!g.categories" class="tag">{{ CATEGORY_LABEL[t.category] ?? t.category }}</span>
              </label>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="card step">
      <div class="num">4</div>
      <div class="body">
        <h2>How many times should each task run?</h2>
        <p class="hint">AI agents don't answer the same way every time. Running each task more than once shows what is real and what is luck.</p>
        <div class="choices">
          <button v-for="r in REPEAT_CHOICES" :key="r.n" type="button" class="choice" :class="{ on: repeats === r.n }" @click="repeats = r.n">
            <strong>{{ r.label }}</strong>
            <span class="small muted">{{ r.hint }}</span>
          </button>
        </div>
        <details class="small" style="margin-top: 14px">
          <summary class="muted">Optional: name and what you expect</summary>
          <label class="field" style="margin-top: 10px">
            <span>Name</span>
            <input v-model="name" type="text" :placeholder="defaultName" />
          </label>
          <label class="field">
            <span>What do you expect to happen?</span>
            <textarea v-model="notes" rows="2" placeholder="e.g. The company skills should fix the pricing and incident tasks without hurting the rest." />
          </label>
        </details>
      </div>
    </div>

    <div class="card summary">
      <div>
        <template v-if="estimate">
          <div class="big tnum">{{ int(estimate.runs) }} runs · about {{ usd(estimate.totalUsd) }}</div>
          <div class="small muted">{{ taskCount }} tasks × 2 versions × {{ repeats }} {{ repeats === 1 ? 'time' : 'times' }}</div>
          <div v-if="!estimate.withinBudget" class="alert error small" style="margin-top: 8px">This is over the ${{ estimate.budgetUsd }} spending limit. Use fewer tasks or fewer repeats.</div>
        </template>
        <div v-else class="muted">
          {{ !oldId || !newId ? 'Choose both versions to see the size and cost.' : !taskCount ? 'Tick at least one task to see the size and cost.' : 'Working out the size and cost…' }}
        </div>
        <div v-if="error" class="alert error small" style="margin-top: 8px">
          {{ error }}
          <ul v-if="errors.length"><li v-for="e in errors" :key="e">{{ e }}</li></ul>
        </div>
      </div>
      <button class="btn primary go" :disabled="!valid || submitting || (estimate !== null && !estimate.withinBudget)" @click="submit">
        {{ submitting ? 'Starting…' : 'Start experiment →' }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.narrow { max-width: 820px; }
.step { display: flex; gap: 16px; }
.step .num { flex: none; width: 30px; height: 30px; border-radius: 99px; background: var(--accent); color: #fff; font-weight: 700; display: grid; place-items: center; }
.step .body { flex: 1; min-width: 0; }
.step h2 { margin: 3px 0 2px; }
.hint { margin: 0 0 10px; color: var(--text-secondary); font-size: 13px; }
.desc { margin: 6px 0 0; }
.old { color: var(--series-1); }
.new { color: var(--series-2); }
.changes { margin-top: 14px; padding: 12px 14px; border-radius: 8px; background: var(--accent-soft); }
.changes ul { margin: 6px 0 0; padding-left: 18px; }
.warn-text { margin: 8px 0 0; color: var(--text-primary); }
.picker { margin-top: 10px; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
.pick-bar { display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: var(--surface-2); border-bottom: 1px solid var(--border); }
.tasklist { display: grid; gap: 10px; padding: 10px 12px; max-height: 340px; overflow: auto; }
.pick-group { display: grid; gap: 4px; }
.group-head { margin-bottom: 2px; }
.task-row { padding-left: 22px; }
.choices { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.choice { display: flex; flex-direction: column; gap: 2px; text-align: left; padding: 10px 12px; border: 1px solid var(--border-strong); border-radius: 8px; background: var(--surface-1); color: var(--text-primary); font: inherit; cursor: pointer; }
.choice.on { border-color: var(--accent); background: var(--accent-soft); outline: 1px solid var(--accent); }
.summary { display: flex; justify-content: space-between; align-items: center; gap: 16px; position: sticky; bottom: 12px; border-color: var(--border-strong); }
.summary .big { font-size: 18px; font-weight: 650; }
.go { padding: 11px 20px; font-size: 15px; white-space: nowrap; }
@media (max-width: 700px) { .choices { grid-template-columns: 1fr; } }
</style>
