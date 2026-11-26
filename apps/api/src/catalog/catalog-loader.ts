import * as fs from 'node:fs';
import * as path from 'node:path';
import YAML from 'yaml';
import {
  AgentConfigSpec,
  AgentConfigSpecSchema,
  SuiteSpec,
  SuiteSpecSchema,
  TaskSpecSchema,
} from '@evals/shared';
import { formatZodIssues } from '../common/zod';
import { hashObject, sha256 } from '../common/hash';
import type { ResolvedTask } from '../db/schema';

export interface LoadedSuite {
  spec: SuiteSpec;
  rootDir: string;
  tasks: ResolvedTask[];
  /** Covers suite.yaml, every task file and every fixture file: any change → new hash. */
  contentHash: string;
}

export interface LoadedSkill {
  name: string;
  description: string;
  dir: string;
  body: string;
}

export class CatalogError extends Error {}

function readYaml(file: string): unknown {
  try {
    return YAML.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new CatalogError(`${file}: invalid YAML: ${(err as Error).message}`);
  }
}

function listFiles(dir: string, pattern: RegExp): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => pattern.test(f))
    .sort()
    .map((f) => path.join(dir, f));
}

/** Prevents fixture paths from escaping the suite dir or the run workspace. */
export function assertSafeRelative(p: string, what: string): void {
  const norm = path.posix.normalize(p.replace(/\\/g, '/'));
  if (path.isAbsolute(p) || norm.startsWith('..') || norm.includes('/../')) {
    throw new CatalogError(`${what}: path must be relative and stay inside its root: ${p}`);
  }
}

export function loadSuite(suiteDir: string): LoadedSuite {
  const suiteFile = path.join(suiteDir, 'suite.yaml');
  const parsed = SuiteSpecSchema.safeParse(readYaml(suiteFile));
  if (!parsed.success) throw new CatalogError(`${suiteFile}:\n  ${formatZodIssues(parsed.error.issues).join('\n  ')}`);
  const spec = parsed.data;

  const hashParts: string[] = [fs.readFileSync(suiteFile, 'utf8')];
  const tasks: ResolvedTask[] = [];
  const seen = new Set<string>();
  for (const file of listFiles(path.join(suiteDir, 'tasks'), /\.ya?ml$/)) {
    const raw = fs.readFileSync(file, 'utf8');
    hashParts.push(raw);
    const t = TaskSpecSchema.safeParse(readYaml(file));
    if (!t.success) throw new CatalogError(`${file}:\n  ${formatZodIssues(t.error.issues).join('\n  ')}`);
    if (seen.has(t.data.id)) throw new CatalogError(`${file}: duplicate task id ${t.data.id}`);
    seen.add(t.data.id);
    for (const fx of t.data.fixtures) {
      assertSafeRelative(fx.path, `${file} fixture`);
      if (fx.from) {
        assertSafeRelative(fx.from, `${file} fixture`);
        const src = path.join(suiteDir, fx.from);
        if (!fs.existsSync(src)) throw new CatalogError(`${file}: fixture source not found: ${fx.from}`);
        hashParts.push(sha256(fs.readFileSync(src)));
      }
    }
    tasks.push({
      ...t.data,
      passThreshold: t.data.passThreshold ?? spec.defaults.passThreshold,
      timeoutSec: t.data.timeoutSec ?? spec.defaults.timeoutSec,
      maxTurns: t.data.maxTurns ?? spec.defaults.maxTurns,
    });
  }
  if (tasks.length === 0) throw new CatalogError(`${suiteDir}: suite has no tasks (expected tasks/*.yaml)`);
  return { spec, rootDir: suiteDir, tasks, contentHash: sha256(hashParts.join('\u0000')).slice(0, 16) };
}

export function loadSuites(catalogDir: string): LoadedSuite[] {
  const root = path.join(catalogDir, 'suites');
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(root, d.name, 'suite.yaml')))
    .map((d) => loadSuite(path.join(root, d.name)));
}

export function parseConfig(raw: unknown, origin: string): AgentConfigSpec {
  const parsed = AgentConfigSpecSchema.safeParse(raw);
  if (!parsed.success) throw new CatalogError(`${origin}:\n  ${formatZodIssues(parsed.error.issues).join('\n  ')}`);
  return parsed.data;
}

export function loadConfigs(catalogDir: string): AgentConfigSpec[] {
  return listFiles(path.join(catalogDir, 'configs'), /\.ya?ml$/).map((f) => parseConfig(readYaml(f), f));
}

export function configHash(spec: AgentConfigSpec): string {
  // Display fields do not change behaviour, so they do not change identity.
  const { name: _n, description: _d, ...behavioural } = spec;
  return hashObject(behavioural);
}

/** Minimal SKILL.md front-matter reader (name/description) — Hermes parses the full file itself. */
export function loadSkills(catalogDir: string): LoadedSkill[] {
  const root = path.join(catalogDir, 'skills');
  if (!fs.existsSync(root)) return [];
  const skills: LoadedSkill[] = [];
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const file = path.join(root, d.name, 'SKILL.md');
    if (!fs.existsSync(file)) continue;
    const body = fs.readFileSync(file, 'utf8');
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(body);
    const meta = (fm ? YAML.parse(fm[1]) : {}) as { name?: string; description?: string };
    if (meta.name && meta.name !== d.name) {
      throw new CatalogError(`${file}: front-matter name "${meta.name}" must match directory "${d.name}"`);
    }
    skills.push({ name: d.name, description: meta.description ?? '', dir: path.join(root, d.name), body });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}
