import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { sha256 } from '../common/hash';
import type { AgentAdapter, AgentRunRequest, AgentRunResult } from './agent.types';

/**
 * Deterministic offline agent (provider: mock). It never calls a model: with probability
 * `mockSkill` it fabricates an answer that satisfies the task's answer/file graders, otherwise it
 * answers wrongly. Used by tests, CI and for exploring the UI without an API key.
 * Command and LLM-judge graders are not satisfiable by design.
 */
export class MockAdapter implements AgentAdapter {
  readonly name = 'mock';

  async run(req: AgentRunRequest): Promise<AgentRunResult> {
    const started = Date.now();
    const roll = parseInt(sha256(`${req.config.id}:${req.runId}`).slice(0, 8), 16) / 0xffffffff;
    const solve = roll < (req.config.mockSkill ?? 0.6);
    const emit = (type: 'system' | 'text' | 'tool_use' | 'tool_result' | 'result', payload: Record<string, unknown>) =>
      req.onEvent({ type, ts: new Date(), payload });

    emit('system', { subtype: 'init', model: `mock/${req.config.model}` });
    await new Promise((r) => setTimeout(r, 150 + Math.floor(roll * 400)));
    if (req.signal.aborted) return this.result('', started, [], { cancelled: true });

    const toolCalls: string[] = [];
    const answerParts: string[] = [];
    for (const g of req.task.graders) {
      const file = 'file' in g ? g.file : undefined;
      let text: string | null = null;
      if (g.type === 'contains') text = (Array.isArray(g.value) ? g.value : [g.value]).join('\n');
      if (g.type === 'exact') text = g.value;
      if (g.type === 'numeric') text = `ANSWER: ${g.value}`;
      if (g.type === 'json') {
        const obj: Record<string, unknown> = {};
        for (const [p, v] of Object.entries(g.expect)) setPath(obj, p, v);
        text = JSON.stringify(obj, null, 2);
      }
      if (g.type === 'file_exists') {
        await this.write(req, g.path, 'created by mock agent\n', toolCalls, emit);
        continue;
      }
      if (text === null) continue;
      if (!solve) text = 'I am not sure.';
      if (file) await this.write(req, file, text, toolCalls, emit);
      else answerParts.push(text);
    }
    const finalText = answerParts.join('\n') || (solve ? 'Done.' : 'I could not complete the task.');
    emit('text', { text: finalText });
    emit('result', { exit_code: 0, text: finalText, tokens: { input: 1200, output: 150, total: 1350 } });
    return this.result(finalText, started, toolCalls);
  }

  private async write(
    req: AgentRunRequest,
    rel: string,
    content: string,
    toolCalls: string[],
    emit: (type: 'tool_use' | 'tool_result', payload: Record<string, unknown>) => void,
  ) {
    const full = path.join(req.workspaceDir, rel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content);
    toolCalls.push('write_file');
    emit('tool_use', { name: 'write_file', input: { path: rel } });
    emit('tool_result', { name: 'write_file', output: `wrote ${content.length} bytes`, duration_ms: 3, is_error: false });
  }

  private result(finalText: string, started: number, toolCalls: string[], extra: Partial<AgentRunResult> = {}): AgentRunResult {
    return {
      finalText,
      exitCode: 0,
      inputTokens: 1200,
      outputTokens: 150,
      durationMs: Date.now() - started,
      toolCalls,
      timedOut: false,
      cancelled: false,
      error: null,
      incomplete: false,
      stderrTail: '',
      ...extra,
    };
  }
}

function setPath(obj: Record<string, unknown>, dotted: string, value: unknown) {
  const keys = dotted.split('.');
  let cur: Record<string, unknown> = obj;
  keys.slice(0, -1).forEach((k) => {
    cur[k] = (cur[k] as Record<string, unknown>) ?? {};
    cur = cur[k] as Record<string, unknown>;
  });
  cur[keys[keys.length - 1]] = value;
}
