<script setup lang="ts">
import { computed } from 'vue';
import type { RunEventDto } from '@evals/shared';
import { ms } from '../format';

const props = defineProps<{ events: RunEventDto[] }>();

type Item =
  | { kind: 'text'; ts: string; text: string }
  | { kind: 'tool'; ts: string; name: string; input: unknown; output: string | null; durationMs: number | null; isError: boolean; index: number }
  | { kind: 'note'; ts: string; text: string; data: Record<string, unknown> }
  | { kind: 'result'; ts: string; data: Record<string, unknown> }
  | { kind: 'stderr'; ts: string; text: string }
  | { kind: 'transcript'; ts: string; messages: unknown[] };

const items = computed<Item[]>(() => {
  const out: Item[] = [];
  const open = new Map<string, Extract<Item, { kind: 'tool' }>>();
  let toolIndex = 0;
  for (const e of props.events) {
    const p = e.payload as Record<string, unknown>;
    switch (e.type) {
      case 'text':
        out.push({ kind: 'text', ts: e.ts, text: String(p.text ?? '') });
        break;
      case 'tool_use': {
        const item = { kind: 'tool' as const, ts: e.ts, name: String(p.name), input: p.input ?? null, output: null, durationMs: null, isError: false, index: ++toolIndex };
        open.set(String(p.tool_call_id ?? p.name), item);
        out.push(item);
        break;
      }
      case 'tool_result': {
        const key = String(p.tool_call_id ?? p.name);
        const item = open.get(key);
        if (item) {
          item.output = String(p.output ?? '');
          item.durationMs = typeof p.duration_ms === 'number' ? p.duration_ms : null;
          item.isError = !!p.is_error;
          open.delete(key);
        } else {
          out.push({ kind: 'tool', ts: e.ts, name: String(p.name), input: null, output: String(p.output ?? ''), durationMs: null, isError: !!p.is_error, index: ++toolIndex });
        }
        break;
      }
      case 'result':
        out.push({ kind: 'result', ts: e.ts, data: p });
        break;
      case 'stderr':
        out.push({ kind: 'stderr', ts: e.ts, text: String(p.text ?? '') });
        break;
      case 'transcript':
        out.push({ kind: 'transcript', ts: e.ts, messages: (p.messages as unknown[]) ?? [] });
        break;
      case 'system': {
        const { subtype: _s, ...rest } = p;
        out.push({ kind: 'note', ts: e.ts, text: 'agent initialised', data: rest });
        break;
      }
      default: {
        const { note, ...rest } = p;
        out.push({ kind: 'note', ts: e.ts, text: String(note ?? e.type), data: rest });
      }
    }
  }
  return out;
});

const t0 = computed(() => (props.events[0] ? new Date(props.events[0].ts).getTime() : 0));
const rel = (ts: string) => `+${((new Date(ts).getTime() - t0.value) / 1000).toFixed(1)}s`;
const fmt = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
const short = (v: unknown) => {
  if (!v || typeof v !== 'object') return '';
  const o = v as Record<string, unknown>;
  const first = o.command ?? o.path ?? o.query ?? o.name ?? Object.values(o)[0];
  const s = typeof first === 'string' ? first : JSON.stringify(first);
  return s && s.length > 90 ? `${s.slice(0, 90)}…` : (s ?? '');
};
</script>

<template>
  <div v-if="!events.length" class="empty">No trace recorded yet.</div>
  <ol v-else class="trace">
    <li v-for="(it, i) in items" :key="i" :class="it.kind">
      <span class="ts faint mono">{{ rel(it.ts) }}</span>
      <div class="body">
        <template v-if="it.kind === 'text'">
          <div class="who">Assistant</div>
          <pre class="text">{{ it.text }}</pre>
        </template>
        <details v-else-if="it.kind === 'tool'" :open="it.isError">
          <summary>
            <span class="toolname mono">{{ it.name }}</span>
            <span class="faint mono small">{{ short(it.input) }}</span>
            <span class="spacer" />
            <span v-if="it.isError" class="pill bad">error</span>
            <span v-if="it.durationMs !== null" class="faint small">{{ ms(it.durationMs) }}</span>
          </summary>
          <div class="io">
            <div><h3>Input</h3><pre>{{ fmt(it.input) }}</pre></div>
            <div><h3>Output</h3><pre>{{ it.output ?? '(no result recorded)' }}</pre></div>
          </div>
        </details>
        <div v-else-if="it.kind === 'result'" class="result small">
          <strong>Agent finished</strong> · exit {{ it.data.exit_code }}
          <template v-if="it.data.tokens"> · {{ (it.data.tokens as any).input?.toLocaleString() }} in / {{ (it.data.tokens as any).output?.toLocaleString() }} out tokens</template>
          <template v-if="it.data.api_calls"> · {{ it.data.api_calls }} model calls</template>
          <div v-if="it.data.error" class="alert error" style="margin-top: 6px">{{ it.data.error }}</div>
        </div>
        <details v-else-if="it.kind === 'stderr'">
          <summary class="muted small">Agent stderr (diagnostics)</summary>
          <pre class="io-pre">{{ it.text }}</pre>
        </details>
        <details v-else-if="it.kind === 'transcript'">
          <summary class="muted small">Full model transcript ({{ it.messages.length }} messages, as sent to the model)</summary>
          <pre class="io-pre">{{ JSON.stringify(it.messages, null, 2) }}</pre>
        </details>
        <details v-else class="note">
          <summary class="muted small">{{ it.text }}</summary>
          <pre class="io-pre">{{ JSON.stringify(it.data, null, 2) }}</pre>
        </details>
      </div>
    </li>
  </ol>
</template>

<style scoped>
.trace { list-style: none; margin: 0; padding: 0; }
.trace li { display: grid; grid-template-columns: 58px 1fr; gap: 10px; padding: 8px 0; border-bottom: 1px dashed var(--border); }
.trace li:last-child { border-bottom: none; }
.ts { font-size: 11.5px; padding-top: 2px; }
.who { font-size: 11.5px; font-weight: 700; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 3px; }
.text { font-family: inherit; font-size: 13.5px; }
summary { display: flex; align-items: center; gap: 8px; list-style: none; }
summary::-webkit-details-marker { display: none; }
summary::before { content: '▸'; color: var(--text-tertiary); font-size: 11px; }
details[open] > summary::before { content: '▾'; }
.toolname { background: var(--accent-soft); color: var(--accent); padding: 1px 7px; border-radius: 5px; font-weight: 600; }
.io { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 8px; }
.io pre, .io-pre { background: var(--surface-2); padding: 10px; border-radius: 8px; max-height: 360px; overflow: auto; margin-top: 6px; }
@media (max-width: 1000px) { .io { grid-template-columns: 1fr; } }
.result { background: var(--surface-2); padding: 8px 10px; border-radius: 8px; }
</style>
