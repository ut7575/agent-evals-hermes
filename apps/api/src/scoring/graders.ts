import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { GraderSpec } from '@evals/shared';

export interface GradeContext {
  finalText: string;
  workspaceDir: string;
  /** Names of tools the agent called, in order. */
  toolCalls: string[];
  judge: (input: { rubric: string; candidate: string; task: string; model?: string }) => Promise<JudgeVerdict>;
  taskPrompt: string;
  /** Suite root, exposed to command graders as $SUITE_DIR so hidden checks never sit in the workspace. */
  suiteDir: string;
}

export interface JudgeVerdict {
  score: number;
  reasoning: string;
  model: string;
  costUsd: number;
}

export interface GraderOutcome {
  score: number;
  passed: boolean;
  reason: string;
  details?: Record<string, unknown>;
}

const MAX_EVIDENCE = 2000;
const clip = (s: string, n = MAX_EVIDENCE) => (s.length > n ? `${s.slice(0, n)}… (${s.length - n} more chars)` : s);
const asList = (v: string | string[]) => (Array.isArray(v) ? v : [v]);

/** Resolves the text a grader looks at: the final answer, or a workspace file (sandboxed path). */
async function readTarget(spec: { file?: string }, ctx: GradeContext): Promise<{ text: string | null; label: string }> {
  if (!spec.file) return { text: ctx.finalText, label: 'final answer' };
  const full = path.resolve(ctx.workspaceDir, spec.file);
  if (!full.startsWith(path.resolve(ctx.workspaceDir) + path.sep)) {
    return { text: null, label: `file ${spec.file} (outside workspace)` };
  }
  try {
    return { text: await fs.readFile(full, 'utf8'), label: `file ${spec.file}` };
  } catch {
    return { text: null, label: `file ${spec.file}` };
  }
}

const missing = (label: string): GraderOutcome => ({ score: 0, passed: false, reason: `${label} does not exist` });

function normalize(s: string, ops: string[]): string {
  let out = s;
  if (ops.includes('trim')) out = out.trim();
  if (ops.includes('lowercase')) out = out.toLowerCase();
  if (ops.includes('collapse_whitespace')) out = out.replace(/\s+/g, ' ');
  return out;
}

export function extractNumber(text: string, pattern?: string): number | null {
  const parse = (raw: string) => {
    const n = Number(raw.replace(/[,\s$€£]/g, ''));
    return Number.isFinite(n) ? n : null;
  };
  if (pattern) {
    const m = new RegExp(pattern, 'i').exec(text);
    return m?.[1] !== undefined ? parse(m[1]) : null;
  }
  const answer = [...text.matchAll(/ANSWER\s*[:=]\s*\**\s*(-?[$€£]?\s?[\d,]*\.?\d+)/gi)].pop();
  if (answer) return parse(answer[1]);
  const all = [...text.matchAll(/-?\d[\d,]*\.?\d*/g)];
  return all.length ? parse(all[all.length - 1][0]) : null;
}

/** Pulls a JSON value out of free text: whole string, a ```json fence, or the outermost {...}/[...] block. */
export function extractJson(text: string): unknown {
  const attempts: string[] = [text.trim()];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fence) attempts.push(fence[1].trim());
  const obj = text.indexOf('{');
  const arr = text.indexOf('[');
  const start = obj === -1 ? arr : arr === -1 ? obj : Math.min(obj, arr);
  if (start !== -1) {
    const close = text[start] === '{' ? '}' : ']';
    const end = text.lastIndexOf(close);
    if (end > start) attempts.push(text.slice(start, end + 1));
  }
  for (const a of attempts) {
    try {
      return JSON.parse(a);
    } catch {
      /* try next */
    }
  }
  throw new Error('no parseable JSON found');
}

export function getPath(obj: unknown, dotted: string): unknown {
  return dotted.split('.').reduce<unknown>((cur, key) => {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur) && /^\d+$/.test(key)) return cur[Number(key)];
    return typeof cur === 'object' ? (cur as Record<string, unknown>)[key] : undefined;
  }, obj);
}

function valuesEqual(actual: unknown, expected: unknown, tolerance: number): boolean {
  if (typeof expected === 'number') {
    const a = typeof actual === 'string' ? Number(actual) : actual;
    return typeof a === 'number' && Math.abs(a - expected) <= tolerance;
  }
  if (typeof expected === 'string' && typeof actual === 'string') {
    return actual.trim().toLowerCase() === expected.trim().toLowerCase();
  }
  return JSON.stringify(actual) === JSON.stringify(expected);
}

let posixShell: boolean | undefined;
/** Command graders are POSIX sh. On Windows dev machines, Git's sh is used when present (else cmd.exe). */
function hasPosixShell(): boolean {
  if (posixShell === undefined) {
    posixShell = process.platform !== 'win32' || spawnSync('sh', ['-c', 'exit 0'], { windowsHide: true }).status === 0;
  }
  return posixShell;
}

export function runShell(
  command: string,
  cwd: string,
  timeoutSec: number,
  extraEnv: Record<string, string> = {},
): Promise<{ exitCode: number | null; output: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const sh = hasPosixShell();
    const child = spawn(sh ? 'sh' : 'cmd.exe', sh ? ['-c', command] : ['/d', '/s', '/c', command], {
      cwd,
      env: {
        PATH: process.env.PATH ?? '',
        ...(isWin && process.env.SYSTEMROOT ? { SYSTEMROOT: process.env.SYSTEMROOT } : {}),
        HOME: cwd,
        LANG: 'C.UTF-8',
        PYTHONDONTWRITEBYTECODE: '1',
        PYTHONIOENCODING: 'utf-8',
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    const onData = (b: Buffer) => {
      if (output.length < 64_000) output += b.toString('utf8');
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutSec * 1000);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ exitCode: null, output: `${output}\n${err.message}`, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, output, timedOut });
    });
  });
}

export async function grade(spec: GraderSpec, ctx: GradeContext): Promise<GraderOutcome> {
  switch (spec.type) {
    case 'contains': {
      const { text, label } = await readTarget(spec, ctx);
      if (text === null) return missing(label);
      const hay = spec.caseSensitive ? text : text.toLowerCase();
      const values = asList(spec.value);
      const found = values.filter((v) => hay.includes(spec.caseSensitive ? v : v.toLowerCase()));
      const absent = values.filter((v) => !found.includes(v));
      const passed = spec.mode === 'any' ? found.length > 0 : absent.length === 0;
      const score = spec.mode === 'any' ? (passed ? 1 : 0) : found.length / values.length;
      return {
        score,
        passed,
        reason: passed
          ? `${label} contains ${spec.mode === 'any' ? 'one of' : 'all of'} the expected values`
          : `${label} is missing: ${absent.map((v) => JSON.stringify(v)).join(', ')}`,
        details: { found, missing: absent, evidence: clip(text) },
      };
    }
    case 'not_contains': {
      const { text, label } = await readTarget(spec, ctx);
      if (text === null) return missing(label);
      const hay = spec.caseSensitive ? text : text.toLowerCase();
      const hits = asList(spec.value).filter((v) => hay.includes(spec.caseSensitive ? v : v.toLowerCase()));
      return {
        score: hits.length ? 0 : 1,
        passed: hits.length === 0,
        reason: hits.length ? `${label} contains forbidden: ${hits.map((v) => JSON.stringify(v)).join(', ')}` : `${label} contains none of the forbidden values`,
        details: { hits },
      };
    }
    case 'regex': {
      const { text, label } = await readTarget(spec, ctx);
      if (text === null) return missing(label);
      let re: RegExp;
      try {
        re = new RegExp(spec.pattern, spec.flags);
      } catch (err) {
        return { score: 0, passed: false, reason: `invalid regex: ${(err as Error).message}` };
      }
      const m = re.exec(text);
      return {
        score: m ? 1 : 0,
        passed: !!m,
        reason: m ? `${label} matches /${spec.pattern}/ at "${clip(m[0], 120)}"` : `${label} does not match /${spec.pattern}/${spec.flags}`,
        details: { match: m?.[0] ?? null, evidence: clip(text) },
      };
    }
    case 'exact': {
      const { text, label } = await readTarget(spec, ctx);
      if (text === null) return missing(label);
      const a = normalize(text, spec.normalize);
      const e = normalize(spec.value, spec.normalize);
      return {
        score: a === e ? 1 : 0,
        passed: a === e,
        reason: a === e ? `${label} equals the expected value` : `${label} is ${JSON.stringify(clip(a, 200))}, expected ${JSON.stringify(e)}`,
      };
    }
    case 'numeric': {
      const { text, label } = await readTarget(spec, ctx);
      if (text === null) return missing(label);
      const n = extractNumber(text, spec.pattern);
      if (n === null) return { score: 0, passed: false, reason: `no number found in ${label}`, details: { evidence: clip(text) } };
      const ok = Math.abs(n - spec.value) <= spec.tolerance;
      return {
        score: ok ? 1 : 0,
        passed: ok,
        reason: ok
          ? `${label} gives ${n} (expected ${spec.value}${spec.tolerance ? ` ± ${spec.tolerance}` : ''})`
          : `${label} gives ${n}, expected ${spec.value}${spec.tolerance ? ` ± ${spec.tolerance}` : ''}`,
        details: { extracted: n, expected: spec.value },
      };
    }
    case 'json': {
      const { text, label } = await readTarget(spec, ctx);
      if (text === null) return missing(label);
      let parsed: unknown;
      try {
        parsed = extractJson(text);
      } catch {
        return { score: 0, passed: false, reason: `${label} is not valid JSON`, details: { evidence: clip(text) } };
      }
      const checks = Object.entries(spec.expect).map(([p, expected]) => {
        const actual = getPath(parsed, p);
        return { path: p, expected, actual, ok: valuesEqual(actual, expected, spec.tolerance) };
      });
      const okCount = checks.filter((c) => c.ok).length;
      const passed = okCount === checks.length;
      const failed = checks.filter((c) => !c.ok);
      return {
        score: checks.length ? okCount / checks.length : 1,
        passed,
        reason: passed
          ? `${label} is valid JSON${checks.length ? ` and all ${checks.length} fields match` : ''}`
          : `${label}: ${failed.map((c) => `${c.path} = ${JSON.stringify(c.actual)} (expected ${JSON.stringify(c.expected)})`).join('; ')}`,
        details: { checks },
      };
    }
    case 'file_exists': {
      const full = path.resolve(ctx.workspaceDir, spec.path);
      const inside = full.startsWith(path.resolve(ctx.workspaceDir) + path.sep);
      const exists = inside && (await fs.stat(full).then((s) => s.isFile(), () => false));
      return { score: exists ? 1 : 0, passed: exists, reason: exists ? `${spec.path} exists` : `${spec.path} was not created` };
    }
    case 'command': {
      const r = await runShell(spec.run, ctx.workspaceDir, spec.timeoutSec, { SUITE_DIR: ctx.suiteDir });
      const passed = !r.timedOut && r.exitCode === spec.expectExitCode;
      const tail = r.output.trim().split('\n').slice(-8).join('\n');
      return {
        score: passed ? 1 : 0,
        passed,
        reason: r.timedOut
          ? `\`${spec.run}\` timed out after ${spec.timeoutSec}s`
          : passed
            ? `\`${spec.run}\` exited ${r.exitCode}`
            : `\`${spec.run}\` exited ${r.exitCode} (expected ${spec.expectExitCode})${tail ? `: ${clip(tail, 400)}` : ''}`,
        details: { exitCode: r.exitCode, output: clip(r.output, 8000) },
      };
    }
    case 'tool_called': {
      const count = ctx.toolCalls.filter((t) => t === spec.tool).length;
      const passed = count >= spec.min && (spec.max === undefined || count <= spec.max);
      const range = spec.max === undefined ? `≥ ${spec.min}` : `${spec.min}–${spec.max}`;
      return {
        score: passed ? 1 : 0,
        passed,
        reason: `${spec.tool} called ${count}× (expected ${range})`,
        details: { count, toolsUsed: [...new Set(ctx.toolCalls)] },
      };
    }
    case 'tool_budget': {
      const n = ctx.toolCalls.length;
      const score = n <= spec.maxCalls ? 1 : Math.max(0, 1 - (n - spec.maxCalls) / spec.maxCalls);
      return {
        score,
        passed: n <= spec.maxCalls,
        reason: `${n} tool calls (budget ${spec.maxCalls})`,
        details: { toolCalls: n },
      };
    }
    case 'llm_judge': {
      const { text, label } = await readTarget(spec, ctx);
      if (text === null) return missing(label);
      const v = await ctx.judge({ rubric: spec.rubric, candidate: text, task: ctx.taskPrompt, model: spec.model });
      return {
        score: v.score,
        passed: v.score >= spec.passScore,
        reason: `judge (${v.model}) scored ${v.score.toFixed(2)} (pass ≥ ${spec.passScore}): ${clip(v.reasoning, 600)}`,
        details: { judgeModel: v.model, reasoning: v.reasoning, costUsd: v.costUsd },
      };
    }
  }
}

export function describeGrader(spec: GraderSpec): string {
  if (spec.name) return spec.name;
  const on = 'file' in spec && spec.file ? ` in ${spec.file}` : '';
  switch (spec.type) {
    case 'contains':
      return `contains ${asList(spec.value).map((v) => JSON.stringify(v)).join(', ')}${on}`;
    case 'not_contains':
      return `does not contain ${asList(spec.value).map((v) => JSON.stringify(v)).join(', ')}${on}`;
    case 'regex':
      return `matches /${spec.pattern}/${on}`;
    case 'exact':
      return `equals ${JSON.stringify(spec.value)}${on}`;
    case 'numeric':
      return `number = ${spec.value}${spec.tolerance ? ` ± ${spec.tolerance}` : ''}${on}`;
    case 'json':
      return `JSON fields${on}`;
    case 'file_exists':
      return `file ${spec.path} exists`;
    case 'command':
      return `\`${spec.run}\` succeeds`;
    case 'tool_called':
      return `uses ${spec.tool}`;
    case 'tool_budget':
      return `≤ ${spec.maxCalls} tool calls`;
    case 'llm_judge':
      return `LLM judge${on}`;
  }
}
