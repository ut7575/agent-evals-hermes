import { ChildProcess, spawn, spawnSync } from 'node:child_process';
import { Logger } from '@nestjs/common';
import type { AgentRunRequest, AgentRunResult, AgentAdapter } from './agent.types';
import { StreamJsonParser } from './stream-json';

/**
 * The JSON request sent on stdin to runtime/hermes_driver.py, which runs one Hermes `AIAgent`
 * conversation in-process. Exported for tests.
 */
export function buildDriverRequest(req: Pick<AgentRunRequest, 'config' | 'maxTurns' | 'prompt' | 'timeoutSec'>, baseUrl: string) {
  const c = req.config;
  return {
    prompt: req.prompt,
    model: c.model,
    provider: c.provider,
    baseUrl,
    toolsets: c.toolsets,
    maxTurns: req.maxTurns,
    preloadSkills: c.preloadSkills ? c.skills : [],
    memory: c.memory.enabled,
    // Hermes' own wall-clock budget, a little under our hard kill so it can wrap up gracefully.
    budgetSeconds: Math.max(10, req.timeoutSec - 15),
  };
}

/** Environment for the agent process: an allow-list, so platform secrets never reach the agent. */
export function buildHermesEnv(req: Pick<AgentRunRequest, 'homeDir'>, apiKey: string | undefined): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HERMES_HOME: req.homeDir,
    HOME: req.homeDir,
    HERMES_YOLO_MODE: '1',
    LANG: 'C.UTF-8',
    LC_ALL: 'C.UTF-8',
    TZ: 'UTC',
    TERM: 'dumb',
    NO_COLOR: '1',
    PYTHONUNBUFFERED: '1',
    PYTHONIOENCODING: 'utf-8',
    PYTHONDONTWRITEBYTECODE: '1',
  };
  if (process.platform === 'win32') {
    for (const k of ['SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'PATHEXT', 'COMSPEC']) {
      if (process.env[k]) env[k] = process.env[k];
    }
  }
  if (apiKey) env.OPENROUTER_API_KEY = apiKey;
  return env;
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } else {
      // Negative pid = the whole process group (agent + any terminal-tool children).
      process.kill(-child.pid, 'SIGTERM');
      setTimeout(() => {
        try {
          process.kill(-child.pid!, 'SIGKILL');
        } catch {
          /* already gone */
        }
      }, 5000).unref();
    }
  } catch {
    child.kill('SIGKILL');
  }
}

/** After the agent exits, SIGKILL anything left in its process group (POSIX only). */
function reapGroup(child: ChildProcess): void {
  if (process.platform === 'win32' || child.pid === undefined) return;
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    /* group already empty */
  }
}

export class HermesAdapter implements AgentAdapter {
  readonly name = 'hermes';
  private readonly logger = new Logger(HermesAdapter.name);

  constructor(
    private readonly opts: { python: string; driver: string; apiKey: string | undefined; baseUrl: string },
  ) {}

  run(req: AgentRunRequest): Promise<AgentRunResult> {
    const started = Date.now();
    const parser = new StreamJsonParser(req.onEvent);
    const request = buildDriverRequest(req, this.opts.baseUrl);
    let stderr = '';
    let timedOut = false;
    let cancelled = false;

    return new Promise<AgentRunResult>((resolve) => {
      const child = spawn(this.opts.python, [this.opts.driver], {
        cwd: req.workspaceDir,
        env: buildHermesEnv(req, this.opts.apiKey),
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
      const { prompt: _p, ...shown } = request;
      req.onEvent({ type: 'platform', ts: new Date(), payload: { note: 'agent started', pid: child.pid, request: shown } });

      const timer = setTimeout(() => {
        timedOut = true;
        req.onEvent({ type: 'platform', ts: new Date(), payload: { note: `timeout after ${req.timeoutSec}s; killing agent` } });
        killTree(child);
      }, req.timeoutSec * 1000);
      const onAbort = () => {
        cancelled = true;
        killTree(child);
      };
      req.signal.addEventListener('abort', onAbort, { once: true });

      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => parser.push(chunk));
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-20_000);
      });
      child.stdin.on('error', () => undefined); // process may exit before reading stdin
      child.stdin.end(JSON.stringify(request), 'utf8');

      let settled = false;
      const finish = (exitCode: number | null, spawnError?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        req.signal.removeEventListener('abort', onAbort);
        parser.end();
        // Terminal-tool children (background servers etc.) may outlive the agent; reap the whole group.
        reapGroup(child);
        const result = parser.result;
        const tokens = (result?.tokens ?? {}) as { input?: number; output?: number };
        if (stderr.trim()) req.onEvent({ type: 'stderr', ts: new Date(), payload: { text: stderr.slice(-8000) } });
        const error = spawnError
          ? `failed to start ${this.opts.python}: ${spawnError.message}`
          : typeof result?.error === 'string'
            ? result.error
            : null;
        resolve({
          finalText: typeof result?.text === 'string' && result.text ? result.text : parser.streamedText,
          exitCode: typeof result?.exit_code === 'number' ? result.exit_code : exitCode,
          inputTokens: tokens.input ?? 0,
          outputTokens: tokens.output ?? 0,
          durationMs: Date.now() - started,
          toolCalls: parser.toolCalls,
          timedOut,
          cancelled,
          error,
          incomplete: !result,
          stderrTail: stderr.slice(-4000),
        });
      };
      child.on('error', (err) => finish(null, err));
      child.on('close', (code) => finish(code));
    }).then((r) => {
      if (r.incomplete && !r.timedOut && !r.cancelled) this.logger.warn(`run ${req.runId}: no result record (exit ${r.exitCode})`);
      return r;
    });
  }
}
