/**
 * Suite self-test: every task must be (a) solvable — its reference solution passes all graders — and
 * (b) not trivially passable — the untouched workspace with an empty answer fails. Catches broken
 * expected values, typos in grader specs and graders that accept anything, before money is spent.
 */
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AgentConfigSpecSchema } from '@evals/shared';
import { loadSkills, loadSuites, loadConfigs } from './catalog-loader';
import { prepareSandbox } from '../runner/sandbox';
import { describeGrader, grade, GradeContext } from '../scoring/graders';
import { aggregate } from '../scoring/scoring.service';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const suites = loadSuites(ROOT);
const config = AgentConfigSpecSchema.parse({ id: 'selftest', name: 'selftest', model: 'none' });
let dataDir: string;
const originalPath = process.env.PATH;

beforeAll(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'selftest-'));
  // Suites call `python3`; on Windows dev machines that is usually `python`. Provide a shim.
  if (spawnSync('python3', ['--version'], { shell: process.platform === 'win32' }).status !== 0) {
    const shimDir = path.join(dataDir, 'shim');
    fs.mkdirSync(shimDir);
    fs.writeFileSync(path.join(shimDir, 'python3.cmd'), '@python %*\r\n');
    fs.writeFileSync(path.join(shimDir, 'python3'), '#!/bin/sh\nexec python "$@"\n', { mode: 0o755 });
    process.env.PATH = `${shimDir}${path.delimiter}${process.env.PATH}`;
  }
});
afterAll(() => {
  process.env.PATH = originalPath;
  fs.rmSync(dataDir, { recursive: true, force: true });
});

describe('catalog', () => {
  it('loads at least one suite, the configs and skills without validation errors', () => {
    expect(suites.length).toBeGreaterThan(0);
    const skills = new Set(loadSkills(ROOT).map((s) => s.name));
    for (const c of loadConfigs(ROOT)) for (const s of c.skills) expect(skills.has(s), `${c.id} → ${s}`).toBe(true);
  });
});

for (const suite of suites) {
  describe(`suite ${suite.spec.id}`, () => {
    for (const task of suite.tasks) {
      const refDir = path.join(suite.rootDir, 'reference', task.id);

      async function run(withReference: boolean) {
        const sb = await prepareSandbox({
          dataDir,
          runId: `${task.id}-${withReference ? 'ref' : 'empty'}`,
          attempt: 1,
          task,
          config,
          maxTurns: 1,
          suiteRootDir: suite.rootDir,
          skillDir: () => '',
        });
        let finalText = '';
        if (withReference) {
          const files = path.join(refDir, 'files');
          if (fs.existsSync(files)) fs.cpSync(files, sb.workspaceDir, { recursive: true });
          const answer = path.join(refDir, 'answer.md');
          if (fs.existsSync(answer)) finalText = fs.readFileSync(answer, 'utf8');
        }
        const ctx: GradeContext = {
          finalText,
          workspaceDir: sb.workspaceDir,
          // A reference "agent" that used the terminal once.
          toolCalls: withReference ? ['terminal'] : [],
          taskPrompt: task.prompt,
          suiteDir: suite.rootDir,
          judge: async () => ({ score: withReference ? 1 : 0, reasoning: 'self-test stub', model: 'stub', costUsd: 0 }),
        };
        const outcomes = [];
        for (const spec of task.graders) {
          outcomes.push({ ...(await grade(spec, ctx)), weight: spec.weight, required: spec.required, name: describeGrader(spec) });
        }
        return { outcomes, ...aggregate(outcomes, task.passThreshold) };
      }

      it(`${task.id}: reference solution passes every grader`, async () => {
        expect(fs.existsSync(refDir), `missing reference/${task.id}`).toBe(true);
        const r = await run(true);
        const failed = r.outcomes.filter((o) => !o.passed).map((o) => `${o.name}: ${o.reason}`);
        expect(failed).toEqual([]);
        expect(r.passed).toBe(true);
      });

      it(`${task.id}: untouched workspace + empty answer fails`, async () => {
        const r = await run(false);
        expect(r.passed).toBe(false);
      });
    }
  });
}
