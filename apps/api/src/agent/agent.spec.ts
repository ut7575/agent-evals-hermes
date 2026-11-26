import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AgentConfigSpecSchema } from '@evals/shared';
import { planRuns } from '../experiments/schedule';
import { collectWorkspace, hermesConfigYaml, HERMES_MEMORY_DELIMITER, prepareSandbox } from '../runner/sandbox';
import { backoffMs } from '../runner/runner.service';
import type { AgentEvent } from './agent.types';
import { classifyFailure } from './classify';
import { buildDriverRequest, buildHermesEnv } from './hermes.adapter';
import { StreamJsonParser } from './stream-json';

const config = (over: object = {}) =>
  AgentConfigSpecSchema.parse({ id: 'c', name: 'C', model: 'openai/gpt-5-mini', toolsets: ['file', 'terminal'], ...over });

describe('StreamJsonParser', () => {
  it('coalesces text deltas, tracks tools and the result across chunk boundaries', () => {
    const events: AgentEvent[] = [];
    const p = new StreamJsonParser((e) => events.push(e));
    const lines = [
      { type: 'system', subtype: 'init', model: 'm', session_id: 's', timestamp: 1 },
      { type: 'text', text: 'Let me ', timestamp: 2 },
      { type: 'text', text: 'look.', timestamp: 3 },
      { type: 'tool_use', name: 'read_file', input: { path: 'a.txt' }, timestamp: 4 },
      { type: 'tool_result', name: 'read_file', output: 'hi', duration_ms: 5, is_error: false, timestamp: 5 },
      { type: 'text', text: 'ANSWER: 4', timestamp: 6 },
      { type: 'result', exit_code: 0, text: 'ANSWER: 4', tokens: { input: 10, output: 2 }, timestamp: 7 },
    ];
    const blob = lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
    p.push(blob.slice(0, 37));
    p.push(blob.slice(37, 140));
    p.push(blob.slice(140));
    p.end();
    expect(events.map((e) => e.type)).toEqual(['system', 'text', 'tool_use', 'tool_result', 'text', 'result']);
    expect(events[1].payload.text).toBe('Let me look.');
    expect(p.toolCalls).toEqual(['read_file']);
    expect(p.result?.exit_code).toBe(0);
  });

  it('survives garbage lines on stdout', () => {
    const events: AgentEvent[] = [];
    const p = new StreamJsonParser((e) => events.push(e));
    p.push('Warning: something\n{"type":"text","text":"x"}\n');
    p.end();
    expect(p.malformedLines).toBe(1);
    expect(p.streamedText).toBe('x');
    expect(p.result).toBeNull();
  });
});

describe('classifyFailure', () => {
  const base = { exitCode: 1, error: null, incomplete: false, timedOut: false, cancelled: false, stderrTail: '' };
  it('treats rate limits as retryable infra', () => {
    expect(classifyFailure({ ...base, error: 'Error code: 429 - rate limited' })).toMatchObject({ kind: 'infra', retryable: true });
  });
  it('treats bad credentials as non-retryable infra', () => {
    expect(classifyFailure({ ...base, error: '401 No auth credentials found' })).toMatchObject({ kind: 'infra', retryable: false });
  });
  it('treats a crash without result as retryable infra', () => {
    expect(classifyFailure({ ...base, incomplete: true, exitCode: 137 })).toMatchObject({ kind: 'infra', retryable: true });
  });
  it('treats an iteration budget failure as an agent result', () => {
    expect(classifyFailure({ ...base, error: 'Reached maximum iterations (25)' })).toEqual({ kind: 'agent' });
  });
  it('treats timeouts as agent results', () => {
    expect(classifyFailure({ ...base, timedOut: true, incomplete: true })).toEqual({ kind: 'agent' });
  });
  it('success is not a failure', () => {
    expect(classifyFailure({ ...base, exitCode: 0 })).toEqual({ kind: 'none' });
  });
});

describe('buildDriverRequest / env', () => {
  const base = { prompt: 'do it', timeoutSec: 300, maxTurns: 12 };
  it('passes model, toolsets, turns, memory and preloaded skills', () => {
    const r = buildDriverRequest({ ...base, config: config({ skills: ['acme'], preloadSkills: true }) }, 'https://or/api/v1');
    expect(r).toMatchObject({
      prompt: 'do it',
      model: 'openai/gpt-5-mini',
      toolsets: ['file', 'terminal'],
      maxTurns: 12,
      preloadSkills: ['acme'],
      memory: false,
      baseUrl: 'https://or/api/v1',
    });
    expect(r.budgetSeconds).toBeLessThan(300);
  });
  it('does not preload skills meant to be discovered', () => {
    const r = buildDriverRequest({ ...base, config: config({ skills: ['acme'], toolsets: ['file', 'skills'] }) }, 'x');
    expect(r.preloadSkills).toEqual([]);
  });
  it('classifies driver crashes as retryable infra and bad requests as permanent', () => {
    const b = { error: 'boom', incomplete: false, timedOut: false, cancelled: false, stderrTail: '' };
    expect(classifyFailure({ ...b, exitCode: 3 })).toMatchObject({ kind: 'infra', retryable: true });
    expect(classifyFailure({ ...b, exitCode: 2 })).toMatchObject({ kind: 'infra', retryable: false });
    expect(classifyFailure({ ...b, exitCode: 3, error: 'ProviderNotConfiguredError: No LLM provider configured' })).toMatchObject({
      kind: 'infra',
      retryable: false,
    });
  });
  it('does not leak platform secrets into the agent environment', () => {
    process.env.DATABASE_URL = 'postgres://secret';
    const env = buildHermesEnv({ homeDir: '/tmp/h' }, 'sk-or-x');
    expect(env.DATABASE_URL).toBeUndefined();
    expect(env.HERMES_HOME).toBe('/tmp/h');
    expect(env.OPENROUTER_API_KEY).toBe('sk-or-x');
  });
});

describe('sandbox', () => {
  it('writes config, seeded memory, skills and fixtures; detects changed files', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sbx-'));
    const suiteDir = path.join(dataDir, 'suite');
    const skillDir = path.join(dataDir, 'skill-acme');
    fs.mkdirSync(path.join(suiteDir, 'fixtures'), { recursive: true });
    fs.mkdirSync(skillDir);
    fs.writeFileSync(path.join(suiteDir, 'fixtures', 'a.csv'), 'x,y\n1,2\n');
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '---\nname: acme\n---\nbody');
    const cfg = config({ toolsets: ['file', 'memory', 'skills'], skills: ['acme'], memory: { enabled: true, notes: ['a', 'b'] } });
    const sb = await prepareSandbox({
      dataDir,
      runId: 'r1',
      attempt: 1,
      task: {
        id: 't', title: 't', category: 'c', tags: [], prompt: 'p', graders: [{ type: 'file_exists', path: 'x', weight: 1, required: false }],
        fixtures: [{ path: 'data/a.csv', from: 'fixtures/a.csv' }, { path: 'note.txt', content: 'hello' }],
        passThreshold: 1, timeoutSec: 60, maxTurns: 5,
      },
      config: cfg,
      maxTurns: 5,
      suiteRootDir: suiteDir,
      skillDir: () => skillDir,
    });
    expect(fs.readFileSync(path.join(sb.homeDir, 'memories', 'MEMORY.md'), 'utf8')).toBe(`a${HERMES_MEMORY_DELIMITER}b`);
    expect(fs.existsSync(path.join(sb.homeDir, 'skills', 'acme', 'SKILL.md'))).toBe(true);
    expect(fs.readFileSync(path.join(sb.homeDir, 'config.yaml'), 'utf8')).toContain('memory_enabled: true');
    fs.writeFileSync(path.join(sb.workspaceDir, 'note.txt'), 'changed');
    fs.writeFileSync(path.join(sb.workspaceDir, 'out.json'), '{}');
    const files = await collectWorkspace(sb.workspaceDir, sb.fixtureHashes);
    expect(Object.fromEntries(files.map((f) => [f.path, f.changed]))).toEqual({ 'data/a.csv': false, 'note.txt': true, 'out.json': true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('disables memory nudges in the Hermes config', () => {
    expect(hermesConfigYaml(config(), 7)).toMatch(/nudge_interval: 0/);
  });
});

describe('planRuns', () => {
  it('produces every (task, arm, repeat) exactly once with interleaved arms', () => {
    const plan = planRuns(['a', 'b', 'c'], 2, 3, 42);
    expect(plan).toHaveLength(18);
    expect(new Set(plan.map((p) => `${p.taskId}:${p.armIndex}:${p.repeatIndex}`)).size).toBe(18);
    // each consecutive pair covers both arms for the same task
    for (let i = 0; i < plan.length; i += 2) {
      expect(plan[i].taskId).toBe(plan[i + 1].taskId);
      expect(plan[i].armIndex).not.toBe(plan[i + 1].armIndex);
    }
  });
  it('is reproducible for a seed', () => {
    expect(planRuns(['a', 'b'], 2, 2, 7)).toEqual(planRuns(['a', 'b'], 2, 2, 7));
  });
});

describe('backoffMs', () => {
  it('grows exponentially and is capped', () => {
    expect(backoffMs(1, () => 0.5)).toBe(10_000);
    expect(backoffMs(2, () => 0.5)).toBe(20_000);
    expect(backoffMs(20, () => 0.5)).toBe(300_000);
  });
});
