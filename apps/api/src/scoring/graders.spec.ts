import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GraderSpec, GraderSpecSchema } from '@evals/shared';
import { extractJson, extractNumber, grade, GradeContext } from './graders';
import { aggregate } from './scoring.service';

let ws: string;
beforeAll(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'graders-'));
  fs.writeFileSync(path.join(ws, 'out.json'), JSON.stringify({ total: 1234.5, region: { top: 'EMEA' }, items: [1, 2] }));
  fs.writeFileSync(path.join(ws, 'report.md'), '# Incident INC-20260101-01\nSeverity: SEV2\n');
});
afterAll(() => fs.rmSync(ws, { recursive: true, force: true }));

const ctx = (over: Partial<GradeContext> = {}): GradeContext => ({
  finalText: 'The total is 42.\nANSWER: 1,250',
  workspaceDir: ws,
  toolCalls: ['read_file', 'terminal', 'terminal'],
  taskPrompt: 'task',
  suiteDir: ws,
  judge: async () => ({ score: 0.8, reasoning: 'good', model: 'judge', costUsd: 0.001 }),
  ...over,
});
const spec = (raw: unknown) => GraderSpecSchema.parse(raw) as GraderSpec;

describe('extractNumber', () => {
  it('prefers the ANSWER line over the last number', () => {
    expect(extractNumber('ANSWER: 7\nsee page 12')).toBe(7);
  });
  it('handles thousands separators and currency', () => {
    expect(extractNumber('ANSWER: $1,234.50')).toBe(1234.5);
  });
  it('falls back to the last number', () => {
    expect(extractNumber('it is 3 then 4')).toBe(4);
  });
});

describe('extractJson', () => {
  it('reads fenced JSON embedded in prose', () => {
    expect(extractJson('Here:\n```json\n{"a":1}\n```\nthanks')).toEqual({ a: 1 });
  });
  it('reads a bare object surrounded by prose', () => {
    expect(extractJson('result {"a":{"b":2}} done')).toEqual({ a: { b: 2 } });
  });
});

describe('grade', () => {
  it('numeric uses ANSWER and tolerance', async () => {
    const r = await grade(spec({ type: 'numeric', value: 1250, tolerance: 0.5 }), ctx());
    expect(r.passed).toBe(true);
  });

  it('contains gives partial credit and names the missing values', async () => {
    const r = await grade(spec({ type: 'contains', value: ['total', 'banana'] }), ctx());
    expect(r.score).toBe(0.5);
    expect(r.passed).toBe(false);
    expect(r.reason).toContain('banana');
  });

  it('json checks dotted paths in a workspace file', async () => {
    const r = await grade(
      spec({ type: 'json', file: 'out.json', expect: { total: 1234.5, 'region.top': 'emea', 'items.1': 2 } }),
      ctx(),
    );
    expect(r.passed).toBe(true);
  });

  it('json reports each mismatching field', async () => {
    const r = await grade(spec({ type: 'json', file: 'out.json', expect: { total: 1 } }), ctx());
    expect(r.passed).toBe(false);
    expect(r.reason).toContain('total = 1234.5');
  });

  it('refuses to read outside the workspace', async () => {
    const r = await grade(spec({ type: 'contains', file: '../../etc/passwd', value: 'root' }), ctx());
    expect(r.passed).toBe(false);
  });

  it('regex against a file', async () => {
    const r = await grade(spec({ type: 'regex', file: 'report.md', pattern: 'INC-\\d{8}-\\d{2}' }), ctx());
    expect(r.passed).toBe(true);
  });

  it('missing file fails with a clear reason', async () => {
    const r = await grade(spec({ type: 'file_exists', path: 'nope.txt' }), ctx());
    expect(r).toMatchObject({ passed: false, reason: 'nope.txt was not created' });
  });

  it('tool_called counts calls', async () => {
    expect((await grade(spec({ type: 'tool_called', tool: 'terminal', min: 2 }), ctx())).passed).toBe(true);
    expect((await grade(spec({ type: 'tool_called', tool: 'terminal', max: 1, min: 0 }), ctx())).passed).toBe(false);
  });

  it('tool_budget decays linearly past the budget', async () => {
    const r = await grade(spec({ type: 'tool_budget', maxCalls: 2 }), ctx());
    expect(r.score).toBeCloseTo(0.5);
    expect(r.passed).toBe(false);
  });

  it('command runs in the workspace', async () => {
    const r = await grade(spec({ type: 'command', run: 'node -e "process.exit(require(\'fs\').existsSync(\'out.json\')?0:3)"' }), ctx());
    expect(r.passed).toBe(true);
  });

  it('llm_judge applies passScore', async () => {
    const r = await grade(spec({ type: 'llm_judge', rubric: 'Is it a sensible answer?', passScore: 0.9 }), ctx());
    expect(r.score).toBe(0.8);
    expect(r.passed).toBe(false);
  });
});

describe('aggregate', () => {
  it('weights scores and enforces required graders', () => {
    const graders = [
      { score: 1, weight: 3, required: false, passed: true },
      { score: 0, weight: 1, required: true, passed: false },
    ];
    expect(aggregate(graders, 0.7)).toEqual({ score: 0.75, passed: false });
    expect(aggregate(graders.map((g) => ({ ...g, required: false })), 0.7)).toEqual({ score: 0.75, passed: true });
  });
});
