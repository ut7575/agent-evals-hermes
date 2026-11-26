import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq, SQL } from 'drizzle-orm';
import type { RunDetail, RunEventDto, RunSummary } from '@evals/shared';
import { toTaskDto } from '../catalog/catalog.service';
import { DB, Db } from '../db/db.module';
import { experimentArms, experiments, graderResults, runEvents, runs } from '../db/schema';

type RunRow = typeof runs.$inferSelect;

function summary(r: RunRow, armLabel: string): RunSummary {
  return {
    id: r.id,
    experimentId: r.experimentId,
    armId: r.armId,
    armLabel,
    taskId: r.taskId,
    taskTitle: r.taskSnapshot.title,
    repeatIndex: r.repeatIndex,
    status: r.status,
    score: r.score,
    passed: r.passed,
    errorKind: r.errorKind ?? null,
    durationMs: r.durationMs,
    costUsd: r.costUsd === null ? null : r.costUsd + (r.judgeCostUsd ?? 0),
    toolCalls: r.toolCalls,
  };
}

@Injectable()
export class RunsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async armLabels(experimentId: string) {
    const arms = await this.db.select().from(experimentArms).where(eq(experimentArms.experimentId, experimentId));
    return new Map(arms.map((a) => [a.id, a]));
  }

  async list(experimentId: string, filter: { taskId?: string; armId?: string; status?: string }): Promise<RunSummary[]> {
    const [exp] = await this.db.select({ id: experiments.id }).from(experiments).where(eq(experiments.id, experimentId));
    if (!exp) throw new NotFoundException(`experiment ${experimentId} not found`);
    const conds: SQL[] = [eq(runs.experimentId, experimentId)];
    if (filter.taskId) conds.push(eq(runs.taskId, filter.taskId));
    if (filter.armId) conds.push(eq(runs.armId, filter.armId));
    if (filter.status) conds.push(eq(runs.status, filter.status as RunRow['status']));
    const rows = await this.db.select().from(runs).where(and(...conds)).orderBy(asc(runs.schedOrder));
    const arms = await this.armLabels(experimentId);
    return rows.map((r) => summary(r, arms.get(r.armId)?.label ?? '?'));
  }

  async get(id: string): Promise<RunDetail> {
    const [r] = await this.db.select().from(runs).where(eq(runs.id, id));
    if (!r) throw new NotFoundException(`run ${id} not found`);
    const arms = await this.armLabels(r.experimentId);
    const arm = arms.get(r.armId)!;
    const grades = await this.db.select().from(graderResults).where(eq(graderResults.runId, id)).orderBy(asc(graderResults.idx));
    const events = await this.db
      .select()
      .from(runEvents)
      .where(and(eq(runEvents.runId, id), eq(runEvents.attempt, r.attempt)))
      .orderBy(asc(runEvents.seq));
    const siblings = await this.db
      .select()
      .from(runs)
      .where(and(eq(runs.experimentId, r.experimentId), eq(runs.taskId, r.taskId)))
      .orderBy(asc(runs.repeatIndex));
    const { specHash, ...spec } = arm.configSnapshot;
    return {
      ...summary(r, arm.label),
      attempt: r.attempt,
      prompt: r.taskSnapshot.prompt,
      finalText: r.finalText,
      exitCode: r.exitCode,
      errorMessage: r.errorMessage,
      inputTokens: r.inputTokens,
      outputTokens: r.outputTokens,
      startedAt: r.startedAt?.toISOString() ?? null,
      finishedAt: r.finishedAt?.toISOString() ?? null,
      model: spec.model,
      graders: grades.map((g) => ({
        id: g.id,
        index: g.idx,
        type: g.type,
        name: g.name,
        weight: g.weight,
        required: g.required,
        score: g.score,
        passed: g.passed,
        reason: g.reason,
        details: g.details,
      })),
      events: events.map(
        (e): RunEventDto => ({ seq: e.seq, type: e.type as RunEventDto['type'], ts: e.ts.toISOString(), payload: e.payload }),
      ),
      workspaceFiles: r.workspaceFiles ?? [],
      task: toTaskDto('', r.taskSnapshot),
      config: { ...spec, specHash, source: 'file', updatedAt: r.createdAt.toISOString() },
      siblings: siblings.filter((s) => s.id !== id).map((s) => summary(s, arms.get(s.armId)?.label ?? '?')),
    };
  }
}
