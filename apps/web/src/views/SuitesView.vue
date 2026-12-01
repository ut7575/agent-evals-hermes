<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import type { SuiteDetail, TaskDto } from '@evals/shared';
import { api } from '../api';
import { usePolled } from '../composables';
import { CATEGORY_LABEL, describeCheck, TASK_GROUPS } from '../plain';

/** One page for tasks: what they are, the groups, and each task with its checks in plain words. */
const props = defineProps<{ id?: string }>();
const router = useRouter();
const { data: suites, error, refresh } = usePolled(api.suites);
const suiteId = ref(props.id ?? '');
const suite = ref<SuiteDetail | null>(null);
const search = ref('');
const open = ref<Set<string>>(new Set());
const msg = ref('');
const reloading = ref(false);

watch(suites, (s) => {
  if (!suiteId.value && s?.length) suiteId.value = s[0].id;
});
watch(
  suiteId,
  async (id) => {
    suite.value = id ? await api.suite(id) : null;
    open.value = new Set();
  },
  { immediate: true },
);
watch(() => props.id, (id) => id && (suiteId.value = id));

const matches = (t: TaskDto) => {
  const q = search.value.trim().toLowerCase();
  return !q || `${t.title} ${t.prompt} ${t.category}`.toLowerCase().includes(q);
};
const groups = computed(() => {
  const tasks = suite.value?.tasks ?? [];
  const known = new Set(TASK_GROUPS.flatMap((g) => g.categories ?? []));
  return TASK_GROUPS.map((g) => ({
    ...g,
    tasks: tasks.filter((t) => (g.categories ? g.categories.includes(t.category) : !known.has(t.category))).filter(matches),
  })).filter((g) => g.tasks.length);
});
const shown = computed(() => groups.value.reduce((n, g) => n + g.tasks.length, 0));

function toggle(id: string) {
  const s = new Set(open.value);
  if (s.has(id)) s.delete(id);
  else s.add(id);
  open.value = s;
}
const allOpen = computed(() => shown.value > 0 && groups.value.every((g) => g.tasks.every((t) => open.value.has(t.id))));
function toggleAll() {
  open.value = allOpen.value ? new Set() : new Set(groups.value.flatMap((g) => g.tasks.map((t) => t.id)));
}

const checkTitle = (g: Record<string, unknown>) => (typeof g.name === 'string' ? g.name : null);
const fileName = (f: { path: string }) => f.path.split('/').pop();

async function reload() {
  reloading.value = true;
  try {
    const r = await api.reloadCatalog();
    msg.value = `Reloaded from files: ${r.suites} task set(s), ${r.configs} agent versions, ${r.skills} skills.`;
    await refresh();
    if (suiteId.value) suite.value = await api.suite(suiteId.value);
  } catch (e) {
    msg.value = (e as Error).message;
  } finally {
    reloading.value = false;
  }
}
</script>

<template>
  <div class="page narrow">
    <h1>Tasks: the test both versions take</h1>
    <p class="muted lead">Tasks are the questions on the exam. In every experiment, the old and the new version get the same tasks, so the comparison is fair.</p>

    <div class="explain">
      <div><span class="ic">1</span><div><strong>A task is one job</strong><br /><span class="small muted">e.g. "quote a parcel price" or "fix this bug". The agent gets the instructions and any files it needs.</span></div></div>
      <div><span class="ic">2</span><div><strong>Each answer is checked automatically</strong><br /><span class="small muted">The platform knows the right answer and checks it. No person needs to mark it.</span></div></div>
      <div><span class="ic">3</span><div><strong>Pass or fail</strong><br /><span class="small muted">A task passes only when its key checks pass. Results are counted per task.</span></div></div>
    </div>

    <div v-if="error" class="alert error">{{ error }}</div>

    <div class="toolbar">
      <label v-if="(suites?.length ?? 0) > 1" class="row small">
        Task set
        <select v-model="suiteId" style="width: auto">
          <option v-for="s in suites" :key="s.id" :value="s.id">{{ s.name }} ({{ s.taskCount }})</option>
        </select>
      </label>
      <input v-model="search" type="text" class="search" placeholder="Find a task…" />
      <button class="btn sm" :disabled="!shown" @click="toggleAll">{{ allOpen ? 'Close all' : 'Open all' }}</button>
      <span class="spacer" />
      <button class="btn primary sm" @click="router.push('/experiments/new')">Use these tasks in an experiment →</button>
    </div>

    <p v-if="suite" class="small muted" style="margin: 0 0 14px">
      <strong>{{ suite.name }}</strong> · {{ suite.tasks.length }} tasks. {{ suite.description }}
      <template v-if="search && shown !== suite.tasks.length"> Showing {{ shown }}.</template>
    </p>
    <div v-if="suite && !shown" class="card empty">No task matches “{{ search }}”.</div>

    <section v-for="g in groups" :key="g.key" class="group">
      <div class="ghead">
        <h2>{{ g.title }} <span class="count">{{ g.tasks.length }}</span></h2>
        <p class="small muted">{{ g.purpose }}</p>
      </div>

      <div class="card list">
        <div v-for="t in g.tasks" :key="t.id" class="task" :class="{ on: open.has(t.id) }">
          <button class="head" :aria-expanded="open.has(t.id)" @click="toggle(t.id)">
            <span class="chev">{{ open.has(t.id) ? '▾' : '▸' }}</span>
            <span class="title">{{ t.title }}</span>
            <span v-if="!g.categories" class="tag">{{ CATEGORY_LABEL[t.category] ?? t.category }}</span>
            <span class="spacer" />
            <span class="small faint">{{ t.graders.length }} {{ t.graders.length === 1 ? 'check' : 'checks' }}</span>
          </button>

          <div v-if="open.has(t.id)" class="body">
            <div class="block">
              <h3>What we ask the agent</h3>
              <pre class="box">{{ t.prompt }}</pre>
            </div>
            <div v-if="t.fixtures.length" class="block">
              <h3>Files the agent gets</h3>
              <span v-for="f in t.fixtures" :key="f.path" class="file mono">{{ fileName(f) }}</span>
            </div>
            <div class="block">
              <h3>How we check the answer</h3>
              <ul class="checks">
                <li v-for="(c, i) in t.graders" :key="i">
                  <span class="dot" />
                  <div>
                    <strong v-if="checkTitle(c)">{{ checkTitle(c) }}</strong>
                    <span v-if="c.required" class="tag" style="margin-left: 6px">must pass</span>
                    <div class="small" :class="{ muted: checkTitle(c) }">{{ describeCheck(c) }}</div>
                  </div>
                </li>
              </ul>
            </div>
            <p v-if="t.rationale" class="small why"><strong>Why this task is here:</strong> {{ t.rationale }}</p>
            <p class="small faint" style="margin: 6px 0 0">Limits: {{ t.timeoutSec }} seconds and up to {{ t.maxTurns }} steps.</p>
          </div>
        </div>
      </div>
    </section>

    <details class="dev small">
      <summary class="muted">For developers: adding or changing tasks</summary>
      <p class="muted">
        Each task is a YAML file in <code>suites/{{ suite?.id ?? '&lt;id&gt;' }}/tasks/</code> with its prompt, files and checks.
        After editing, press Reload. Every experiment records a fingerprint of the exact tasks it used
        (<span class="mono">{{ suite?.contentHash }}</span>), so editing tasks never changes old results.
      </p>
      <button class="btn sm" :disabled="reloading" @click="reload">↻ Reload tasks from files</button>
      <span v-if="msg" class="small muted" style="margin-left: 8px">{{ msg }}</span>
    </details>
  </div>
</template>

<style scoped>
.narrow { max-width: 920px; }
.lead { font-size: 15px; margin: 6px 0 16px; }
.explain { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; margin-bottom: 22px; }
.explain > div { display: flex; gap: 10px; background: var(--surface-1); border: 1px solid var(--border); border-radius: var(--radius); padding: 12px 14px; }
.ic { flex: none; width: 24px; height: 24px; border-radius: 99px; background: var(--accent-soft); color: var(--accent); font-weight: 700; display: grid; place-items: center; font-size: 13px; }
.toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
.search { max-width: 260px; }
.group { margin-top: 22px; }
.ghead h2 { margin: 0; display: flex; align-items: center; gap: 8px; }
.ghead p { margin: 2px 0 10px; max-width: 760px; }
.count { font-size: 12px; font-weight: 600; background: var(--surface-2); border: 1px solid var(--border); border-radius: 99px; padding: 0 8px; color: var(--text-secondary); }
.list { padding: 0; overflow: hidden; }
.task + .task { border-top: 1px solid var(--border); }
.head { width: 100%; display: flex; align-items: center; gap: 10px; padding: 12px 16px; background: none; border: none; font: inherit; color: inherit; text-align: left; cursor: pointer; }
.head:hover, .task.on .head { background: var(--surface-2); }
.chev { color: var(--text-tertiary); width: 12px; }
.title { font-weight: 600; }
.head .tag { margin: 0; }
.body { padding: 4px 16px 16px 38px; }
.block { margin-top: 12px; }
.block h3 { margin-bottom: 6px; }
.box { background: var(--surface-2); padding: 10px 12px; border-radius: 8px; max-height: 300px; overflow: auto; }
.file { display: inline-block; font-size: 12px; background: var(--surface-2); border: 1px solid var(--border); border-radius: 6px; padding: 2px 8px; margin: 0 6px 6px 0; }
.checks { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; }
.checks li { display: flex; gap: 10px; }
.dot { flex: none; width: 8px; height: 8px; margin-top: 7px; border-radius: 99px; background: var(--accent); }
.why { margin: 12px 0 0; padding: 8px 12px; background: var(--accent-soft); border-radius: 8px; }
.dev { margin-top: 28px; padding-top: 12px; border-top: 1px solid var(--border); }
@media (max-width: 800px) { .explain { grid-template-columns: 1fr; } }
</style>
