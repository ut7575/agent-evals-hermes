import { hostname } from 'node:os';
import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { Pool } from 'pg';
import { CatalogService } from '../catalog/catalog.service';
import { ENV, Env } from '../config/env';
import { DB, Db, PG_POOL } from '../db/db.module';
import { experimentArms, experiments, graderResults, runEvents, runs, suites } from '../db/schema';
import { AgentAdapter, AgentEvent, AgentRunResult } from '../agent/agent.types';
import { classifyFailure } from '../agent/classify';
import { HermesAdapter } from '../agent/hermes.adapter';
import { MockAdapter } from '../agent/mock.adapter';
import { MetricsService } from '../metrics/metrics.service';
import { PricingService } from '../pricing/pricing.service';
import { InfraError } from '../scoring/judge.service';
import { ScoringService } from '../scoring/scoring.service';
import { collectWorkspace, prepareSandbox, removeSandbox, Sandbox } from './sandbox';

const LEASE_SEC = 90;
const POLL_MS = 1000;

/** Exponential backoff with jitter for transient infra failures: ~10s, ~20s, ~40s… capped at 5 min. */
export function backoffMs(attempt: number, rand = Math.random): number {
  const base = Math.min(300_000, 10_000 * 2 ** Math.max(0, attempt - 1));
  return Math.round(base * (0.75 + rand() * 0.5));
}

/**
 * Durable work queue on Postgres. Every run is a row; workers claim rows with
 * `FOR UPDATE SKIP LOCKED`, hold a lease they renew while the agent runs, and a crashed worker's
 * runs return to the queue when the lease expires. No Redis, no lost work on restart, and the
 * same code scales to several worker containers sharing one database.
 */
@Injectable()
export class RunnerService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(RunnerService.name);
  private readonly workerId = `${hostname()}:${process.pid}`;
  private readonly active = new Map<string, { controller: AbortController; experimentId: string }>();
  private timers: NodeJS.Timeout[] = [];
  private ticking = false;
  private stopping = false;
  private readonly hermes: AgentAdapter;
  private readonly mock = new MockAdapter();

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    private readonly catalog: CatalogService,
    private readonly scoring: ScoringService,
    private readonly pricing: PricingService,
    private readonly metrics: MetricsService,
  ) {
    this.hermes = new HermesAdapter({
      python: env.HERMES_PYTHON,
      driver: env.HERMES_DRIVER,
      apiKey: env.OPENROUTER_API_KEY,
      baseUrl: env.OPENROUTER_BASE_URL,
    });
  }

  onApplicationBootstrap() {
    if (!this.env.RUNNER_ENABLED) {
      this.logger.log('runner disabled (RUNNER_ENABLED=false): this instance only serves the API');
      return;
    }
    this.logger.log(`runner ${this.workerId} started, concurrency ${this.env.RUNNER_CONCURRENCY}`);
    this.timers.push(setInterval(() => void this.tick(), POLL_MS));
    this.timers.push(setInterval(() => void this.renewLeases(), (LEASE_SEC / 3) * 1000));
    this.timers.push(setInterval(() => void this.recoverExpired(), 30_000));
    void this.recoverExpired();
  }

  async onApplicationShutdown() {
    this.stopping = true;
    this.timers.forEach(clearInterval);
    // Hand in-flight runs back to the queue rather than recording a half-finished result.
    const ids = [...this.active.keys()];
    for (const { controller } of this.active.values()) controller.abort();
    if (ids.length) {
      await this.db
        .update(runs)
        .set({ status: 'queued', leaseUntil: null, workerId: null, availableAt: new Date(), attempt: sql`greatest(${runs.attempt} - 1, 0)` })
        .where(and(inArray(runs.id, ids), eq(runs.status, 'running')));
      this.logger.log(`returned ${ids.length} in-flight runs to the queue`);
    }
  }

  get activeCount() {
    return this.active.size;
  }

  /** Aborts in-flight runs of an experiment (queued ones are cancelled by the caller). */
  abortExperiment(experimentId: string) {
    for (const { controller, experimentId: e } of this.active.values()) if (e === experimentId) controller.abort();
  }

  private async tick() {
    if (this.ticking || this.stopping) return;
    this.ticking = true;
    try {
      while (this.active.size < this.env.RUNNER_CONCURRENCY && !this.stopping) {
        const claimed = await this.claim();
        if (!claimed) break;
        const controller = new AbortController();
        this.active.set(claimed.id, { controller, experimentId: claimed.experimentId });
        this.metrics.activeRuns.set(this.active.size);
        void this.execute(claimed.id, controller).finally(() => {
          this.active.delete(claimed.id);
          this.metrics.activeRuns.set(this.active.size);
        });
      }
    } catch (err) {
      this.logger.error(`queue tick failed: ${(err as Error).message}`);
    } finally {
      this.ticking = false;
    }
  }

  private async claim(): Promise<{ id: string; experimentId: string } | null> {
    const { rows } = await this.pool.query<{ id: string; experiment_id: string }>(
      `UPDATE runs SET status = 'running', attempt = attempt + 1, worker_id = $1,
              lease_until = now() + make_interval(secs => $2), started_at = now()
        WHERE id = (
          SELECT r.id FROM runs r JOIN experiments e ON e.id = r.experiment_id
           WHERE r.status = 'queued' AND r.available_at <= now() AND e.status IN ('queued', 'running')
           ORDER BY e.created_at, r.sched_order
           FOR UPDATE OF r SKIP LOCKED
           LIMIT 1)
        RETURNING id, experiment_id`,
      [this.workerId, LEASE_SEC],
    );
    if (!rows[0]) return null;
    await this.db
      .update(experiments)
      .set({ status: 'running', startedAt: sql`coalesce(${experiments.startedAt}, now())` })
      .where(and(eq(experiments.id, rows[0].experiment_id), eq(experiments.status, 'queued')));
    return { id: rows[0].id, experimentId: rows[0].experiment_id };
  }

  private async renewLeases() {
    const ids = [...this.active.keys()];
    if (!ids.length) return;
    await this.db
      .update(runs)
      .set({ leaseUntil: sql`now() + make_interval(secs => ${LEASE_SEC})` })
      .where(and(inArray(runs.id, ids), eq(runs.status, 'running')))
      .catch((err) => this.logger.warn(`lease renewal failed: ${err.message}`));
  }

  /** Runs whose worker died (lease expired) go back to the queue, or fail once out of attempts. */
  private async recoverExpired() {
    try {
      const { rowCount: requeued } = await this.pool.query(
        `UPDATE runs SET status = 'queued', available_at = now(), lease_until = NULL, worker_id = NULL
          WHERE status = 'running' AND lease_until < now() AND attempt < $1`,
        [this.env.RUN_MAX_ATTEMPTS],
      );
      const { rows: failed } = await this.pool.query<{ experiment_id: string }>(
        `UPDATE runs SET status = 'error', error_kind = 'infra', error_message = 'worker lost (lease expired) on final attempt',
                finished_at = now(), lease_until = NULL
          WHERE status = 'running' AND lease_until < now()
          RETURNING experiment_id`,
      );
      if (requeued) this.logger.warn(`re-queued ${requeued} runs from expired leases`);
      for (const e of new Set(failed.map((r) => r.experiment_id))) await this.maybeComplete(e);
    } catch (err) {
      this.logger.warn(`lease recovery failed: ${(err as Error).message}`);
    }
  }

  private async execute(runId: string, controller: AbortController) {
    const [run] = await this.db.select().from(runs).where(eq(runs.id, runId));
    const [arm] = await this.db.select().from(experimentArms).where(eq(experimentArms.id, run.armId));
    const [exp] = await this.db.select().from(experiments).where(eq(experiments.id, run.experimentId));
    const [suite] = await this.db.select().from(suites).where(eq(suites.id, exp.suiteId));
    const config = arm.configSnapshot;
    const task = run.taskSnapshot;
    const model = config.model;
    const log = this.logger;

    let seq = 0;
    const pending: (typeof runEvents.$inferInsert)[] = [];
    const flush = async () => {
      if (!pending.length) return;
      const batch = pending.splice(0, pending.length);
      await this.db.insert(runEvents).values(batch).onConflictDoNothing();
    };
    const onEvent = (e: AgentEvent) => {
      pending.push({ runId, attempt: run.attempt, seq: seq++, type: e.type, ts: e.ts, payload: e.payload });
    };
    const flushTimer = setInterval(() => void flush().catch(() => undefined), 2000);

    let sandbox: Sandbox | null = null;
    try {
      if (!suite) throw new Error(`suite ${exp.suiteId} no longer exists; fixtures cannot be staged`);
      const maxTurns = config.maxTurns ?? task.maxTurns;
      const timeoutSec = Math.min(task.timeoutSec, this.env.RUN_TIMEOUT_SEC);
      sandbox = await prepareSandbox({
        dataDir: this.env.DATA_DIR,
        runId,
        attempt: run.attempt,
        task,
        config,
        maxTurns,
        suiteRootDir: suite.rootDir,
        skillDir: (n) => this.catalog.skillDir(n),
      });
      onEvent({
        type: 'platform',
        ts: new Date(),
        payload: {
          note: 'sandbox ready',
          attempt: run.attempt,
          model,
          toolsets: config.toolsets,
          skills: config.skills,
          preloadSkills: config.preloadSkills,
          memory: config.memory.enabled ? { notes: config.memory.notes.length, userProfile: config.memory.userProfile.length } : 'disabled',
          maxTurns,
          timeoutSec,
          fixtures: task.fixtures.map((f) => f.path),
        },
      });

      let result: AgentRunResult;
      if (config.provider === 'openrouter' && !this.env.OPENROUTER_API_KEY) {
        result = this.syntheticFailure('OPENROUTER_API_KEY is not set (401: no auth credentials)');
      } else {
        const adapter = config.provider === 'mock' ? this.mock : this.hermes;
        result = await adapter.run({
          runId,
          prompt: task.prompt,
          config,
          maxTurns,
          timeoutSec,
          homeDir: sandbox.homeDir,
          workspaceDir: sandbox.workspaceDir,
          signal: controller.signal,
          onEvent,
          task,
        });
      }
      const agentCost = (await this.pricing.cost(model, result.inputTokens, result.outputTokens)) ?? null;
      const usage = {
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        costUsd: config.provider === 'mock' ? 0 : agentCost,
        durationMs: result.durationMs,
        toolCalls: result.toolCalls.length,
        exitCode: result.exitCode,
        finalText: result.finalText,
      };
      this.metrics.tokens.inc({ model, direction: 'input' }, result.inputTokens);
      this.metrics.tokens.inc({ model, direction: 'output' }, result.outputTokens);
      if (agentCost) this.metrics.costUsd.inc({ model }, agentCost);
      this.metrics.runDuration.observe({ model }, result.durationMs / 1000);

      if (result.cancelled) {
        if (this.stopping) return; // shutdown hands the run back to the queue
        await this.finish(runId, { status: 'cancelled', ...usage });
        return;
      }

      const failure = classifyFailure(result);
      if (failure.kind === 'infra') {
        onEvent({ type: 'platform', ts: new Date(), payload: { note: 'infrastructure failure', reason: failure.reason, retryable: failure.retryable } });
        await this.infraFailure(runId, run.attempt, failure.retryable, failure.reason, usage, model);
        return;
      }

      let scored;
      try {
        scored = await this.scoring.score(task, {
          finalText: result.finalText,
          workspaceDir: sandbox.workspaceDir,
          toolCalls: result.toolCalls,
          suiteDir: suite.rootDir,
        });
      } catch (err) {
        if (!(err instanceof InfraError)) throw err;
        onEvent({ type: 'platform', ts: new Date(), payload: { note: 'grading failed (infra)', reason: err.message } });
        await this.infraFailure(runId, run.attempt, err.retryable, err.message, usage, model);
        return;
      }
      const workspaceFiles = await collectWorkspace(sandbox.workspaceDir, sandbox.fixtureHashes);
      const errorKind = result.timedOut ? 'timeout' : failure.kind === 'agent' ? 'agent' : null;
      const status = scored.passed ? 'passed' : 'failed';

      await this.db.transaction(async (tx) => {
        await tx.delete(graderResults).where(eq(graderResults.runId, runId));
        if (scored.graders.length) {
          await tx.insert(graderResults).values(
            scored.graders.map((g) => ({
              runId,
              idx: g.index,
              type: g.spec.type,
              name: g.name,
              weight: g.weight,
              required: g.required,
              score: g.score,
              passed: g.passed,
              reason: g.reason,
              details: g.details ?? null,
              spec: g.spec,
            })),
          );
        }
      });
      if (scored.judgeCostUsd) this.metrics.costUsd.inc({ model: 'judge' }, scored.judgeCostUsd);
      await this.finish(runId, {
        status,
        ...usage,
        score: scored.score,
        passed: scored.passed,
        errorKind,
        errorMessage: result.timedOut ? `timed out after ${timeoutSec}s` : result.error,
        judgeCostUsd: scored.judgeCostUsd,
        workspaceFiles,
      });
      this.metrics.runsFinished.inc({ status, error_kind: errorKind ?? 'none', model });
    } catch (err) {
      log.error(`run ${runId} crashed: ${(err as Error).stack}`);
      onEvent({ type: 'platform', ts: new Date(), payload: { note: 'platform error', error: (err as Error).message } });
      await this.infraFailure(runId, run.attempt, true, `platform error: ${(err as Error).message}`, {}, model);
    } finally {
      clearInterval(flushTimer);
      await flush().catch((err) => log.warn(`event flush failed for ${runId}: ${err.message}`));
      if (sandbox && !this.env.KEEP_SANDBOXES) await removeSandbox(sandbox);
      await this.maybeComplete(run.experimentId);
    }
  }

  private syntheticFailure(error: string): AgentRunResult {
    return {
      finalText: '',
      exitCode: 1,
      inputTokens: 0,
      outputTokens: 0,
      durationMs: 0,
      toolCalls: [],
      timedOut: false,
      cancelled: false,
      error,
      incomplete: true,
      stderrTail: '',
    };
  }

  private async infraFailure(
    runId: string,
    attempt: number,
    retryable: boolean,
    reason: string,
    usage: Partial<typeof runs.$inferInsert>,
    model: string,
  ) {
    if (retryable && attempt < this.env.RUN_MAX_ATTEMPTS) {
      const delay = backoffMs(attempt);
      this.logger.warn(`run ${runId} attempt ${attempt} infra failure, retry in ${Math.round(delay / 1000)}s: ${reason}`);
      this.metrics.runRetries.inc({ model });
      await this.db
        .update(runs)
        .set({ status: 'queued', availableAt: new Date(Date.now() + delay), leaseUntil: null, workerId: null, errorKind: 'infra', errorMessage: reason })
        // Guard: a run cancelled meanwhile must stay cancelled.
        .where(and(eq(runs.id, runId), eq(runs.status, 'running')));
      return;
    }
    await this.finish(runId, { status: 'error', errorKind: 'infra', errorMessage: reason, ...usage, score: null, passed: null });
    this.metrics.runsFinished.inc({ status: 'error', error_kind: 'infra', model });
  }

  private async finish(runId: string, values: Partial<typeof runs.$inferInsert>) {
    await this.db
      .update(runs)
      .set({ ...values, finishedAt: new Date(), leaseUntil: null })
      .where(and(eq(runs.id, runId), eq(runs.status, 'running')));
  }

  async maybeComplete(experimentId: string) {
    await this.pool.query(
      `UPDATE experiments SET status = 'completed', finished_at = now()
        WHERE id = $1 AND status IN ('queued', 'running')
          AND NOT EXISTS (SELECT 1 FROM runs WHERE experiment_id = $1 AND status IN ('queued', 'running'))`,
      [experimentId],
    );
  }
}
