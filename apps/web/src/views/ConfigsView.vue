<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import type { AgentConfigDto, SkillDto } from '@evals/shared';
import { KNOWN_TOOLSETS } from '@evals/shared';
import { api, ApiError } from '../api';
import { ago } from '../format';

const router = useRouter();
const configs = ref<AgentConfigDto[]>([]);
const skills = ref<SkillDto[]>([]);
const models = ref<{ id: string; inputPerM: number; outputPerM: number }[]>([]);
const selected = ref<string[]>([]);
const editing = ref<null | { mode: 'create' | 'edit'; draft: Draft }>(null);
const error = ref<string | null>(null);
const errors = ref<string[]>([]);

interface Draft {
  id: string;
  name: string;
  description: string;
  provider: 'openrouter' | 'mock';
  model: string;
  toolsets: string[];
  skills: string[];
  preloadSkills: boolean;
  memoryEnabled: boolean;
  notes: string;
  userProfile: string;
  maxTurns: number | null;
}

async function load() {
  [configs.value, skills.value] = await Promise.all([api.configs(), api.skills()]);
}
onMounted(async () => {
  await load();
  models.value = await api.models().catch(() => []);
});

function toDraft(c?: AgentConfigDto, clone = false): Draft {
  return {
    id: c ? (clone ? `${c.id}-copy` : c.id) : '',
    name: c ? (clone ? `${c.name} (copy)` : c.name) : '',
    description: c?.description ?? '',
    provider: c?.provider ?? 'openrouter',
    model: c?.model ?? 'anthropic/claude-haiku-5.5',
    toolsets: c ? [...c.toolsets] : ['file', 'terminal'],
    skills: c ? [...c.skills] : [],
    preloadSkills: c?.preloadSkills ?? false,
    memoryEnabled: c?.memory.enabled ?? false,
    notes: c?.memory.notes.join('\n') ?? '',
    userProfile: c?.memory.userProfile.join('\n') ?? '',
    maxTurns: c?.maxTurns ?? null,
  };
}
function fromDraft(d: Draft) {
  const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);
  return {
    id: d.id,
    name: d.name,
    description: d.description,
    provider: d.provider,
    model: d.model,
    toolsets: d.toolsets,
    skills: d.skills,
    preloadSkills: d.preloadSkills,
    memory: { enabled: d.memoryEnabled, notes: lines(d.notes), userProfile: lines(d.userProfile) },
    ...(d.maxTurns ? { maxTurns: d.maxTurns } : {}),
  };
}
const price = computed(() => {
  const m = models.value.find((x) => x.id === editing.value?.draft.model);
  return m ? `$${m.inputPerM.toFixed(2)} / $${m.outputPerM.toFixed(2)} per M tokens (in/out)` : '';
});

async function save() {
  if (!editing.value) return;
  error.value = null;
  errors.value = [];
  try {
    const body = fromDraft(editing.value.draft);
    if (editing.value.mode === 'create') await api.createConfig(body);
    else await api.updateConfig(body.id, body);
    editing.value = null;
    await load();
  } catch (e) {
    error.value = (e as Error).message;
    errors.value = e instanceof ApiError ? e.details : [];
  }
}
async function remove(c: AgentConfigDto) {
  if (!confirm(`Delete config ${c.id}? Past experiments keep their snapshot.`)) return;
  await api.deleteConfig(c.id);
  await load();
}
function toggleSel(id: string) {
  selected.value = selected.value.includes(id) ? selected.value.filter((x) => x !== id) : [...selected.value, id];
}
function toggle<T>(list: T[], v: T) {
  const i = list.indexOf(v);
  if (i >= 0) list.splice(i, 1);
  else list.push(v);
}
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1>Agent configurations</h1>
        <p class="muted">A configuration is model + toolsets + skills + memory for Hermes Agent. File configs live in <code>configs/*.yaml</code>; clone one to edit it here.</p>
      </div>
      <div class="row">
        <button v-if="selected.length >= 2" class="btn primary" @click="router.push({ path: '/experiments/new', query: { configs: selected.join(',') } })">
          Compare {{ selected.length }} selected →
        </button>
        <button class="btn" @click="editing = { mode: 'create', draft: toDraft() }">+ New config</button>
      </div>
    </div>

    <div class="card" style="padding: 6px 8px">
      <table class="data">
        <thead>
          <tr><th /><th>Config</th><th>Model</th><th>Toolsets</th><th>Skills</th><th>Memory</th><th>Source</th><th /></tr>
        </thead>
        <tbody>
          <tr v-for="c in configs" :key="c.id">
            <td><input type="checkbox" :checked="selected.includes(c.id)" @change="toggleSel(c.id)" :aria-label="`select ${c.id}`" /></td>
            <td><strong>{{ c.name }}</strong><div class="faint mono small">{{ c.id }} · {{ c.specHash }}</div><div class="small muted">{{ c.description }}</div></td>
            <td class="mono small">{{ c.provider === 'mock' ? `mock (${c.mockSkill})` : c.model }}</td>
            <td><span v-for="t in c.toolsets" :key="t" class="tag">{{ t }}</span></td>
            <td>
              <span v-for="s in c.skills" :key="s" class="tag">{{ s }}</span>
              <span v-if="c.skills.length" class="faint small">{{ c.preloadSkills ? 'preloaded' : 'discoverable' }}</span>
              <span v-else class="faint">—</span>
            </td>
            <td>{{ c.memory.enabled ? `on (${c.memory.notes.length + c.memory.userProfile.length} seeded)` : 'off' }}</td>
            <td class="small muted">{{ c.source === 'file' ? 'file' : 'UI/API' }}<div class="faint">{{ ago(c.updatedAt) }}</div></td>
            <td style="white-space: nowrap">
              <button class="btn sm" @click="editing = { mode: 'create', draft: toDraft(c, true) }">Clone</button>
              <template v-if="c.source === 'api'">
                <button class="btn sm" @click="editing = { mode: 'edit', draft: toDraft(c) }">Edit</button>
                <button class="btn sm danger" @click="remove(c)">Delete</button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="editing" class="modal" @click.self="editing = null">
      <div class="card dialog">
        <h2>{{ editing.mode === 'create' ? 'New configuration' : `Edit ${editing.draft.id}` }}</h2>
        <div class="grid grid-2">
          <label class="field"><span>Id</span><input v-model="editing.draft.id" type="text" :disabled="editing.mode === 'edit'" placeholder="haiku-with-web" /></label>
          <label class="field"><span>Name</span><input v-model="editing.draft.name" type="text" /></label>
        </div>
        <label class="field"><span>Description</span><input v-model="editing.draft.description" type="text" /></label>
        <div class="grid grid-2">
          <label class="field">
            <span>Provider</span>
            <select v-model="editing.draft.provider"><option value="openrouter">OpenRouter (real Hermes run)</option><option value="mock">Mock (offline)</option></select>
          </label>
          <label class="field">
            <span>Model</span>
            <input v-model="editing.draft.model" type="text" list="models" />
            <datalist id="models"><option v-for="m in models" :key="m.id" :value="m.id" /></datalist>
            <small class="faint">{{ price }}</small>
          </label>
        </div>
        <div class="field">
          <span class="lbl">Toolsets</span>
          <label v-for="t in KNOWN_TOOLSETS" :key="t" class="chk"><input type="checkbox" :checked="editing.draft.toolsets.includes(t)" @change="toggle(editing.draft.toolsets, t)" /> {{ t }}</label>
        </div>
        <div class="field">
          <span class="lbl">Skills</span>
          <label v-for="s in skills" :key="s.name" class="chk" :title="s.description"><input type="checkbox" :checked="editing.draft.skills.includes(s.name)" @change="toggle(editing.draft.skills, s.name)" /> {{ s.name }}</label>
          <label class="chk"><input v-model="editing.draft.preloadSkills" type="checkbox" /> preload into system prompt (otherwise the agent discovers them via the <code>skills</code> toolset)</label>
        </div>
        <div class="field">
          <label class="chk"><input v-model="editing.draft.memoryEnabled" type="checkbox" /> <strong>Persistent memory</strong> (requires the <code>memory</code> toolset)</label>
        </div>
        <div v-if="editing.draft.memoryEnabled" class="grid grid-2">
          <label class="field"><span>Seed MEMORY.md (one entry per line)</span><textarea v-model="editing.draft.notes" rows="4" /></label>
          <label class="field"><span>Seed USER.md profile (one per line)</span><textarea v-model="editing.draft.userProfile" rows="4" /></label>
        </div>
        <label class="field" style="max-width: 220px"><span>Max turns override</span><input v-model.number="editing.draft.maxTurns" type="number" min="1" placeholder="task default" /></label>
        <div v-if="error" class="alert error small">{{ error }}<ul v-if="errors.length"><li v-for="e in errors" :key="e">{{ e }}</li></ul></div>
        <div class="row" style="justify-content: flex-end; margin-top: 12px">
          <button class="btn" @click="editing = null">Cancel</button>
          <button class="btn primary" @click="save">Save</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.35); display: grid; place-items: center; z-index: 40; padding: 20px; }
.dialog { width: min(760px, 100%); max-height: 90vh; overflow: auto; }
.chk { display: inline-flex; align-items: center; gap: 5px; margin: 0 14px 6px 0; font-size: 13px; }
.lbl { display: block; font-size: 12.5px; font-weight: 600; margin-bottom: 5px; }
</style>
