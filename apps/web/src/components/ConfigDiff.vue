<script setup lang="ts">
/** "What actually changed between the arms" — only fields that differ are highlighted. */
import { computed } from 'vue';
import type { AgentConfigDto } from '@evals/shared';
import { seriesColor } from '../format';

const props = defineProps<{ configs: { label: string; config: AgentConfigDto }[] }>();

const fields: { key: string; label: string; get: (c: AgentConfigDto) => string }[] = [
  { key: 'provider', label: 'Provider', get: (c) => c.provider },
  { key: 'model', label: 'Model', get: (c) => c.model },
  { key: 'toolsets', label: 'Toolsets', get: (c) => c.toolsets.join(', ') || '—' },
  { key: 'skills', label: 'Skills', get: (c) => (c.skills.length ? `${c.skills.join(', ')}${c.preloadSkills ? ' (preloaded)' : ' (discoverable)'}` : '—') },
  { key: 'memory', label: 'Memory', get: (c) => (c.memory.enabled ? `on · ${c.memory.notes.length} notes, ${c.memory.userProfile.length} profile facts` : 'off') },
  { key: 'maxTurns', label: 'Max turns', get: (c) => (c.maxTurns ? String(c.maxTurns) : 'task default') },
  { key: 'specHash', label: 'Spec hash', get: (c) => c.specHash },
];
const rows = computed(() =>
  fields.map((f) => {
    const values = props.configs.map((c) => f.get(c.config));
    return { ...f, values, differs: new Set(values).size > 1 };
  }),
);
</script>

<template>
  <table class="data">
    <thead>
      <tr>
        <th />
        <th v-for="(c, i) in configs" :key="i">
          <span class="row"><span class="swatch" :style="{ background: seriesColor(i) }" />{{ c.label }}</span>
        </th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="r in rows" :key="r.key" :class="{ differs: r.differs && r.key !== 'specHash' }">
        <td class="muted small">{{ r.label }}<span v-if="r.differs && r.key !== 'specHash'" class="pill info" style="margin-left: 6px">changed</span></td>
        <td v-for="(v, i) in r.values" :key="i" :class="{ mono: r.key === 'model' || r.key === 'specHash' }">{{ v }}</td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
tr.differs td { background: var(--accent-soft); }
</style>
