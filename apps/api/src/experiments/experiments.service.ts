import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type {
  AgentConfigSpec,
  CostEstimate,
  CreateExperimentInput,
  ExperimentDetail,
  ExperimentSummary,
} from '@evals/shared';
import { CreateExperimentSchema } from '@evals/shared';
import { armStats, categoryBreakdown, comparisons, taskBreakdown } from '../analysis/analysis';
import { CatalogService } from '../catalog/catalog.service';
import { formatZodIssues } from '../common/zod';
import { ENV, Env } from '../config/env';
import { DB, Db } from '../db/db.module';
import { experimentArms, experiments, graderResults, runEvents, runs } from '../db/schema';
import { PricingService } from '../pricing/pricing.service';
import { RunnerService } from '../runner/runner.service';
import { planRuns } from './schedule';

/** Used for estimates until this platform has measured real runs of a model. */
const DEFAULT_TOKENS = { input: 40_000, output: 1_500 };

@Injectable()
export class ExperimentsService {
  private readonly logger = new Logger(ExperimentsService.name);

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
    private readonly catalog: CatalogService,
    private readonly pricing: PricingService,
    private readonly runner: RunnerService,
  ) {}

  private parse(raw: unknown) {
    const parsed = CreateExperimentSchema.safeParse(raw);
    if (!parsed.success) throw new BadRequestException({ message: 'Validation failed', errors: formatZodIssues(parsed.error.issues) });
    return parsed.data;
  }

  private async resolve(input: ReturnType<typeof CreateExperimentSchema.parse>) {
    const suite = await this.catalog.getSuiteRow(input.suiteId);
    let taskList = await this.catalog.getSuiteTasks(input.suiteId);
    if (input.taskIds?.length) {
      const unknown = input.taskIds.filter((id) => !taskList.some((t) => t.id === id));
      if (unknown.length) throw new BadRequestException(`unknown task ids: ${unknown.join(', ')}`);
      taskList = taskList.filter((t) => input.taskIds!.includes(t.id));
    }
    const configs = await Promise.all(input.configIds.map((id) => this.catalog.getConfig(id)));
    return { suite, taskList, configs };
  }

  /** Average tokens per run measured on this platform for a model (falls back to a default). */
  private async tokenProfile(model: string) {
    const [row] = await this.db
      .select({
        n: sql<number>`count(*)::int`,
        input: sql<number>`coalesce(avg(${runs.inputTokens}), 0)::float`,
        output: sql<number>`coalesce(avg(${runs.outputTokens}), 0)::float`,
      })
      .from(runs)
      .innerJoin(experimentArms, eq(experimentArms.id, runs.armId))
      .where(and(inArray(runs.status, ['passed', 'failed']), sql`${experimentArms.configSnapshot}->>'model' = ${model}`));
    return row && row.n >= 5 ? { input: row.input, output: row.output, measured: true } : { ...DEFAULT_TOKENS, measured: false };
  }

  async estimate(raw: unknown): Promise<CostEstimate> {
    const input = this.parse(raw);
    const { taskList, configs } = await this.resolve(input);
    const runsPerArm = taskList.length * input.repeats;
    const perArm = await Promise.all(
      configs.map(async (c) => {
        if (c.provider === 'mock') return { configId: c.id, model: c.model, runs: runsPerArm, estUsd: 0, pricePerMInput: 0, pricePerMOutput: 0 };
        const price = await this.pricing.price(c.model);
        const tokens = await this.tokenProfile(c.model);
        const perRun = price ? tokens.input * price.input + tokens.output * price.output : 0;
        return {
          configId: c.id,
          model: c.model,
          runs: runsPerArm,
          estUsd: perRun * runsPerArm,
          pricePerMInput: price ? price.input * 1e6 : null,
          pricePerMOutput: price ? price.output * 1e6 : null,
        };
      }),
    );
    const judgeGraders = taskList.reduce((a, t) => a + t.graders.filter((g) => g.type === 'llm_judge').length, 0);
    const judgePrice = judgeGraders ? await this.pricing.price(this.env.JUDGE_MODEL) : null;
    const judgeUsd = judgePrice ? judgeGraders * input.repeats * configs.length * (2_500 * judgePrice.input + 300 * judgePrice.output) : 0;
    const totalUsd = perArm.reduce((a, p) => a + p.estUsd, 0) + judgeUsd;
    const budget = this.env.EXPERIMENT_BUDGET_USD || null;
    return {
      runs: runsPerArm * configs.length,
      perArm,
      totalUsd,
      assumptions:
        `Tokens per run = average of this platform's past runs of the same model, or ${DEFAULT_TOKENS.input.toLocaleString()} input / ` +
        `${DEFAULT_TOKENS.output.toLocaleString()} output when fewer than 5 exist. Prices from OpenRouter's public list (no cache discount).` +
        (judgeUsd ? ` Includes ~$${judgeUsd.toFixed(3)} of LLM-judge calls (${this.env.JUDGE_MODEL}).` : ''),
      budgetUsd: budget,
      withinBudget: budget === null || totalUsd <= budget,
    };
  }

  async create(raw: unknown): Promise<{ id: string }> {
    const input = this.parse(raw);
    const { suite, taskList, configs } = await this.resolve(input);
    const est = await this.estimate(raw);
    if (!est.withinBudget) {
      throw new BadRequestException(
        `Estimated cost $${est.totalUsd.toFixed(2)} exceeds EXPERIMENT_BUDGET_USD=$${est.budgetUsd}. Reduce tasks/repeats or raise the budget.`,
      );
    }
    const baselineId = input.baselineConfigId ?? input.configIds[0];
    // Baseline first so arm order (and colours in the UI) are stable.
    const ordered = [...configs].sort((a, b) => Number(b.id === baselineId) - Number(a.id === baselineId));
    const plan = planRuns(
      taskList.map((t) => t.id),
      ordered.length,
      input.repeats,
      Math.floor(Math.random() * 2 ** 31),
    );

    const id = await this.db.transaction(async (tx) => {
      const [exp] = await tx
        .insert(experiments)
        .values({
          name: input.name,
          suiteId: suite.id,
          suiteName: suite.name,
          suiteHash: suite.contentHash,
          status: 'queued',
          repeats: input.repeats,
          notes: input.notes ?? null,
        })
        .returning({ id: experiments.id });
      const arms = await tx
        .insert(experimentArms)
        .values(
          ordered.map((c, ord) => {
            const { specHash, source: _s, updatedAt: _u, ...spec } = c;
            return {
              experimentId: exp.id,
              configId: c.id,
              label: c.name,
              isBaseline: c.id === baselineId,
              ord,
              configSnapshot: { ...(spec as AgentConfigSpec), specHash },
            };
          }),
        )
        .returning({ id: experimentArms.id });
      const byId = new Map(taskList.map((t) => [t.id, t]));
      const values = plan.map((p) => ({
        experimentId: exp.id,
        armId: arms[p.armIndex].id,
        taskId: p.taskId,
        taskSnapshot: byId.get(p.taskId)!,
        repeatIndex: p.repeatIndex,
        schedOrder: p.schedOrder,
        status: 'queued' as const,
      }));
      for (let i = 0; i < values.length; i += 500) await tx.insert(runs).values(values.slice(i, i + 500));
      return exp.id;
    });
    this.logger.log(`experiment ${id} created: ${plan.length} runs, est. $${est.totalUsd.toFixed(2)}`);
    return { id };
  }

  async list(): Promise<ExperimentSummary[]> {
    const rows = await this.db.select().from(experiments).orderBy(desc(experiments.createdAt)).limit(200);
    if (!rows.length) return [];
    return Promise.all(rows.map((r) => this.summarize(r)));
  }

  private async progress(experimentId: string) {
    const counts = await this.db
      .select({
        status: runs.status,
        n: sql<number>`count(*)::int`,
        cost: sql<number>`coalesce(sum(coalesce(${runs.costUsd}, 0) + coalesce(${runs.judgeCostUsd}, 0)), 0)::float`,
      })
      .from(runs)
      .where(eq(runs.experimentId, experimentId))
      .groupBy(runs.status);
    const by = (s: string) => counts.find((c) => c.status === s)?.n ?? 0;
    const total = counts.reduce((a, c) => a + c.n, 0);
    return {
      progress: {
        total,
        done: by('passed') + by('failed') + by('error') + by('cancelled'),
        running: by('running'),
        queued: by('queued'),
        errors: by('error'),
      },
      costUsd: counts.reduce((a, c) => a + c.cost, 0),
    };
  }

  private async summarize(r: typeof experiments.$inferSelect): Promise<ExperimentSummary> {
    const arms = await this.db.select().from(experimentArms).where(eq(experimentArms.experimentId, r.id)).orderBy(asc(experimentArms.ord));
    const { progress, costUsd } = await this.progress(r.id);
    let headline: ExperimentSummary['headline'] = null;
    if (progress.done > 0 && arms.length >= 2) {
      const detail = await this.analyze(r.id, arms);
      const c = detail.comparisons[0];
      if (c) headline = { verdict: c.verdict, delta: c.passRateDelta.estimate };
    }
    return {
      id: r.id,
      name: r.name,
      suiteId: r.suiteId,
      suiteName: r.suiteName,
      status: r.status,
      repeats: r.repeats,
      arms: arms.map((a) => ({ id: a.id, label: a.label, isBaseline: a.isBaseline })),
      progress,
      costUsd,
      createdAt: r.createdAt.toISOString(),
      startedAt: r.startedAt?.toISOString() ?? null,
      finishedAt: r.finishedAt?.toISOString() ?? null,
      headline,
    };
  }

  private async analyze(experimentId: string, arms: (typeof experimentArms.$inferSelect)[]) {
    const rs = await this.db
      .select({
        id: runs.id,
        armId: runs.armId,
        taskId: runs.taskId,
        status: runs.status,
        passed: runs.passed,
        score: runs.score,
        errorKind: runs.errorKind,
        costUsd: runs.costUsd,
        judgeCostUsd: runs.judgeCostUsd,
        inputTokens: runs.inputTokens,
        outputTokens: runs.outputTokens,
        durationMs: runs.durationMs,
        toolCalls: runs.toolCalls,
        title: sql<string>`${runs.taskSnapshot}->>'title'`,
        category: sql<string>`${runs.taskSnapshot}->>'category'`,
        repeatIndex: runs.repeatIndex,
      })
      .from(runs)
      .where(eq(runs.experimentId, experimentId))
      .orderBy(asc(runs.schedOrder));
    const a = arms.map((x) => ({ id: x.id, configId: x.configId, label: x.label, isBaseline: x.isBaseline }));
    const taskMap = new Map<string, { id: string; title: string; category: string }>();
    for (const r of rs) if (!taskMap.has(r.taskId)) taskMap.set(r.taskId, { id: r.taskId, title: r.title, category: r.category });
    const taskList = [...taskMap.values()].sort((x, y) => x.category.localeCompare(y.category) || x.id.localeCompare(y.id));
    const stats = a.map((arm) => armStats(arm, rs));
    return {
      stats,
      comparisons: a.length >= 2 ? comparisons(a, rs, stats) : [],
      tasks: taskBreakdown(a, taskList, rs),
      categories: categoryBreakdown(a, taskList, rs),
    };
  }

  async get(id: string): Promise<ExperimentDetail> {
    const [r] = await this.db.select().from(experiments).where(eq(experiments.id, id));
    if (!r) throw new NotFoundException(`experiment ${id} not found`);
    const arms = await this.db.select().from(experimentArms).where(eq(experimentArms.experimentId, id)).orderBy(asc(experimentArms.ord));
    const { progress, costUsd } = await this.progress(id);
    const analysis = await this.analyze(id, arms);
    const c = analysis.comparisons[0];
    return {
      id: r.id,
      name: r.name,
      suiteId: r.suiteId,
      suiteName: r.suiteName,
      suiteHash: r.suiteHash,
      status: r.status,
      repeats: r.repeats,
      notes: r.notes,
      progress,
      costUsd,
      createdAt: r.createdAt.toISOString(),
      startedAt: r.startedAt?.toISOString() ?? null,
      finishedAt: r.finishedAt?.toISOString() ?? null,
      headline: c && progress.done ? { verdict: c.verdict, delta: c.passRateDelta.estimate } : null,
      arms: arms.map((x) => {
        const { specHash, ...spec } = x.configSnapshot;
        return {
          id: x.id,
          configId: x.configId,
          label: x.label,
          isBaseline: x.isBaseline,
          configSnapshot: { ...spec, specHash, source: 'file' as const, updatedAt: r.createdAt.toISOString() },
        };
      }),
      ...analysis,
    };
  }

  async cancel(id: string) {
    const [r] = await this.db.select().from(experiments).where(eq(experiments.id, id));
    if (!r) throw new NotFoundException(`experiment ${id} not found`);
    if (r.status === 'completed' || r.status === 'cancelled') throw new ConflictException(`experiment is already ${r.status}`);
    await this.db.transaction(async (tx) => {
      await tx.update(experiments).set({ status: 'cancelled', finishedAt: new Date() }).where(eq(experiments.id, id));
      await tx
        .update(runs)
        .set({ status: 'cancelled', finishedAt: new Date() })
        .where(and(eq(runs.experimentId, id), inArray(runs.status, ['queued', 'running'])));
    });
    this.runner.abortExperiment(id);
  }

  /** Re-queues runs that ended in an infrastructure error (e.g. after topping up credits). */
  async retryErrors(id: string): Promise<{ requeued: number }> {
    const updated = await this.db
      .update(runs)
      .set({ status: 'queued', attempt: 0, availableAt: new Date(), errorKind: null, errorMessage: null, finishedAt: null })
      .where(and(eq(runs.experimentId, id), eq(runs.status, 'error')))
      .returning({ id: runs.id });
    if (updated.length) {
      await this.db.update(experiments).set({ status: 'running', finishedAt: null }).where(eq(experiments.id, id));
    }
    return { requeued: updated.length };
  }

  async remove(id: string) {
    const [r] = await this.db.select().from(experiments).where(eq(experiments.id, id));
    if (!r) throw new NotFoundException(`experiment ${id} not found`);
    if (r.status === 'running' || r.status === 'queued') throw new ConflictException('cancel the experiment before deleting it');
    await this.db.delete(experiments).where(eq(experiments.id, id));
  }

  // ---- portable result bundles ---------------------------------------------

  async exportBundle(id: string) {
    const [exp] = await this.db.select().from(experiments).where(eq(experiments.id, id));
    if (!exp) throw new NotFoundException(`experiment ${id} not found`);
    const arms = await this.db.select().from(experimentArms).where(eq(experimentArms.experimentId, id));
    const runRows = await this.db.select().from(runs).where(eq(runs.experimentId, id));
    const ids = runRows.map((r) => r.id);
    const events = ids.length ? await this.db.select().from(runEvents).where(inArray(runEvents.runId, ids)) : [];
    const grades = ids.length ? await this.db.select().from(graderResults).where(inArray(graderResults.runId, ids)) : [];
    return { format: 'agent-evals/experiment@1', exportedAt: new Date().toISOString(), experiment: exp, arms, runs: runRows, events, graderResults: grades };
  }

  async importBundle(bundle: Awaited<ReturnType<ExperimentsService['exportBundle']>>): Promise<{ id: string; imported: boolean }> {
    if (bundle?.format !== 'agent-evals/experiment@1') throw new BadRequestException('not an agent-evals experiment bundle');
    const id = bundle.experiment.id;
    const [existing] = await this.db.select({ id: experiments.id }).from(experiments).where(eq(experiments.id, id));
    if (existing) return { id, imported: false };
    const date = (v: unknown) => (v ? new Date(v as string) : null);
    await this.db.transaction(async (tx) => {
      const e = bundle.experiment;
      await tx.insert(experiments).values({ ...e, createdAt: date(e.createdAt)!, startedAt: date(e.startedAt), finishedAt: date(e.finishedAt) });
      await tx.insert(experimentArms).values(bundle.arms);
      for (let i = 0; i < bundle.runs.length; i += 200) {
        await tx.insert(runs).values(
          bundle.runs.slice(i, i + 200).map((r) => ({
            ...r,
            availableAt: date(r.availableAt)!,
            leaseUntil: null,
            startedAt: date(r.startedAt),
            finishedAt: date(r.finishedAt),
            createdAt: date(r.createdAt)!,
          })),
        );
      }
      for (let i = 0; i < bundle.events.length; i += 500) {
        await tx.insert(runEvents).values(bundle.events.slice(i, i + 500).map((ev) => ({ ...ev, ts: date(ev.ts)! })));
      }
      for (let i = 0; i < bundle.graderResults.length; i += 500) {
        await tx.insert(graderResults).values(bundle.graderResults.slice(i, i + 500));
      }
    });
    return { id, imported: true };
  }
}
