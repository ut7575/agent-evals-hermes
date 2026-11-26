import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import YAML from 'yaml';
import type { AgentConfigSpec } from '@evals/shared';
import { sha256 } from '../common/hash';
import type { ResolvedTask, WorkspaceFile } from '../db/schema';

/** Hermes stores memory entries in MEMORY.md / USER.md separated by this delimiter. */
export const HERMES_MEMORY_DELIMITER = '\n§\n';

export interface Sandbox {
  root: string;
  homeDir: string;
  workspaceDir: string;
  fixtureHashes: Map<string, string>;
}

/** The per-run Hermes config: everything behavioural comes from the experiment's config snapshot. */
export function hermesConfigYaml(config: AgentConfigSpec, maxTurns: number): string {
  return YAML.stringify({
    model: { default: config.model, provider: config.provider },
    agent: { max_turns: maxTurns },
    memory: {
      memory_enabled: config.memory.enabled,
      user_profile_enabled: config.memory.enabled,
      // No "consider saving a memory" nudges: they add turns that differ between arms.
      nudge_interval: 0,
    },
  });
}

/**
 * Creates `<DATA_DIR>/runs/<runId>/{home,workspace}`:
 *  - home/      → HERMES_HOME: config.yaml, memories/, skills/ (fresh per run → no cross-run leakage)
 *  - workspace/ → cwd of the agent, seeded with the task fixtures
 */
export async function prepareSandbox(opts: {
  dataDir: string;
  runId: string;
  attempt: number;
  task: ResolvedTask;
  config: AgentConfigSpec;
  maxTurns: number;
  suiteRootDir: string;
  skillDir: (name: string) => string;
}): Promise<Sandbox> {
  const root = path.join(opts.dataDir, 'runs', `${opts.runId}-${opts.attempt}`);
  await fs.rm(root, { recursive: true, force: true });
  const homeDir = path.join(root, 'home');
  const workspaceDir = path.join(root, 'workspace');
  await fs.mkdir(homeDir, { recursive: true });
  await fs.mkdir(workspaceDir, { recursive: true });

  await fs.writeFile(path.join(homeDir, 'config.yaml'), hermesConfigYaml(opts.config, opts.maxTurns));

  if (opts.config.memory.enabled) {
    const memDir = path.join(homeDir, 'memories');
    await fs.mkdir(memDir, { recursive: true });
    if (opts.config.memory.notes.length) {
      await fs.writeFile(path.join(memDir, 'MEMORY.md'), opts.config.memory.notes.join(HERMES_MEMORY_DELIMITER));
    }
    if (opts.config.memory.userProfile.length) {
      await fs.writeFile(path.join(memDir, 'USER.md'), opts.config.memory.userProfile.join(HERMES_MEMORY_DELIMITER));
    }
  }

  if (opts.config.skills.length) {
    const skillsRoot = path.join(homeDir, 'skills');
    for (const name of opts.config.skills) {
      await fs.cp(opts.skillDir(name), path.join(skillsRoot, name), { recursive: true });
    }
  }

  const fixtureHashes = new Map<string, string>();
  for (const fx of opts.task.fixtures) {
    const dest = path.join(workspaceDir, fx.path);
    if (!path.resolve(dest).startsWith(path.resolve(workspaceDir) + path.sep)) throw new Error(`fixture escapes workspace: ${fx.path}`);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    const content = fx.from !== undefined ? await fs.readFile(path.join(opts.suiteRootDir, fx.from)) : Buffer.from(fx.content ?? '');
    await fs.writeFile(dest, content);
    fixtureHashes.set(fx.path.replace(/\\/g, '/'), sha256(content));
  }
  return { root, homeDir, workspaceDir, fixtureHashes };
}

const SKIP_DIRS = new Set(['.git', 'node_modules', '__pycache__', '.pytest_cache', '.venv', '.hermes']);
const MAX_FILES = 60;
const MAX_TEXT = 32_000;

/** Snapshot of the workspace after the run, so a reviewer can see exactly what the agent produced. */
export async function collectWorkspace(workspaceDir: string, fixtureHashes: Map<string, string>): Promise<WorkspaceFile[]> {
  const out: WorkspaceFile[] = [];
  async function walk(dir: string) {
    if (out.length >= MAX_FILES) return;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= MAX_FILES) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await walk(full);
        continue;
      }
      if (!e.isFile()) continue;
      const rel = path.relative(workspaceDir, full).replace(/\\/g, '/');
      const buf = await fs.readFile(full);
      const binary = buf.subarray(0, 8000).includes(0);
      const text = binary ? null : buf.toString('utf8');
      out.push({
        path: rel,
        size: buf.length,
        content: text === null ? null : text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}\n… (truncated)` : text,
        changed: fixtureHashes.get(rel) !== sha256(buf),
      });
    }
  }
  await walk(workspaceDir);
  return out;
}

export async function removeSandbox(sb: Sandbox): Promise<void> {
  await fs.rm(sb.root, { recursive: true, force: true }).catch(() => undefined);
}
