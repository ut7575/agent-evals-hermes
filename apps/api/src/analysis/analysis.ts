import type { ArmStats, Comparison, TaskBreakdownRow } from '@evals/shared';
import {
  bootstrapMean,
  comparePaired,
  explain,
  holm,
  mean,
  percentile,
  perTask,
  RunObservation,
  verdictFor,
  wilson,
} from './stats';

export interface AnalysisRun {
  id: string;
  armId: string;
  taskId: string;
  status: string;
  passed: boolean | null;
  score: number | null;
  errorKind: string | null;
  costUsd: number | null;
  judgeCostUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  durationMs: number | null;
  toolCalls: number;
}

export interface AnalysisArm {
  id: string;
  configId: string;
  label: string;
  isBaseline: boolean;
}

export interface AnalysisTask {
  id: string;
  title: string;
  category: string;
}

/** Graded = produced a pass/fail we trust. Infra errors and cancellations are excluded, not counted as failures. */
export const isGraded = (r: AnalysisRun) => (r.status === 'passed' || r.status === 'failed') && r.score !== null;

const obs = (rs: AnalysisRun[]): RunObservation[] =>
  rs.filter(isGraded).map((r) => ({ taskId: r.taskId, passed: !!r.passed, score: r.score ?? 0 }));

export function armStats(arm: AnalysisArm, all: AnalysisRun[]): ArmStats {
  const rs = all.filter((r) => r.armId === arm.id);
  const graded = rs.filter(isGraded);
  const passes = graded.filter((r) => r.passed).length;
  const taskScores = [...perTask(obs(rs)).values()].map((t) => t.score);
  const finished = rs.filter((r) => r.durationMs !== null && r.status !== 'cancelled');
  const cost = rs.reduce((a, r) => a + (r.costUsd ?? 0) + (r.judgeCostUsd ?? 0), 0);
  const inTok = rs.reduce((a, r) => a + (r.inputTokens ?? 0), 0);
  const outTok = rs.reduce((a, r) => a + (r.outputTokens ?? 0), 0);
  const durations = graded.map((r) => r.durationMs ?? 0);
  return {
    armId: arm.id,
    configId: arm.configId,
    label: arm.label,
    isBaseline: arm.isBaseline,
    n: graded.length,
    passes,
    passRate: wilson(passes, graded.length),
    meanScore: bootstrapMean(taskScores, { seed: 17 }),
    costUsd: { total: cost, perRun: finished.length ? cost / finished.length : 0 },
    tokens: { input: inTok, output: outTok, perRun: finished.length ? (inTok + outTok) / finished.length : 0 },
    latencyMs: { p50: percentile(durations, 0.5) || 0, p95: percentile(durations, 0.95) || 0 },
    toolCalls: { mean: graded.length ? mean(graded.map((r) => r.toolCalls)) : 0 },
    infraErrors: rs.filter((r) => r.status === 'error').length,
    timeouts: graded.filter((r) => r.errorKind === 'timeout').length,
  };
}

export function comparisons(arms: AnalysisArm[], all: AnalysisRun[], stats: ArmStats[]): Comparison[] {
  const baseline = arms.find((a) => a.isBaseline) ?? arms[0];
  const candidates = arms.filter((a) => a.id !== baseline.id);
  const base = obs(all.filter((r) => r.armId === baseline.id));
  const raw = candidates.map((c, i) => comparePaired(base, obs(all.filter((r) => r.armId === c.id)), { seed: 101 + i }));
  const adjusted = holm(raw.map((r) => r.pValue));
  const statFor = (id: string) => stats.find((s) => s.armId === id)!;
  return candidates.map((c, i) => {
    const cmp = raw[i];
    const verdict = verdictFor(cmp, adjusted[i]);
    return {
      baselineArmId: baseline.id,
      candidateArmId: c.id,
      pairedTasks: cmp.pairedTasks,
      passRateDelta: cmp.passRateDelta,
      scoreDelta: cmp.scoreDelta,
      pValue: cmp.pValue,
      pValueAdjusted: adjusted[i],
      verdict,
      summary: explain(verdict, cmp, adjusted[i], { baseline: baseline.label, candidate: c.label }),
      wins: cmp.wins,
      losses: cmp.losses,
      ties: cmp.ties,
      minDetectableEffect: cmp.minDetectableEffect,
      costDeltaPerRunUsd: statFor(c.id).costUsd.perRun - statFor(baseline.id).costUsd.perRun,
      latencyDeltaP50Ms: statFor(c.id).latencyMs.p50 - statFor(baseline.id).latencyMs.p50,
    };
  });
}

export function taskBreakdown(arms: AnalysisArm[], tasks: AnalysisTask[], all: AnalysisRun[]): TaskBreakdownRow[] {
  const baseline = arms.find((a) => a.isBaseline) ?? arms[0];
  const firstCandidate = arms.find((a) => a.id !== baseline.id);
  return tasks.map((t) => {
    const cells = arms.map((a) => {
      const rs = all.filter((r) => r.taskId === t.id && r.armId === a.id);
      const graded = rs.filter(isGraded);
      const passes = graded.filter((r) => r.passed).length;
      return {
        armId: a.id,
        n: graded.length,
        passes,
        passRate: graded.length ? passes / graded.length : NaN,
        meanScore: graded.length ? mean(graded.map((r) => r.score ?? 0)) : NaN,
        runIds: rs.map((r) => r.id),
      };
    });
    const b = cells.find((c) => c.armId === baseline.id)!;
    const c = firstCandidate ? cells.find((x) => x.armId === firstCandidate.id)! : null;
    const delta = c && b.n && c.n ? c.passRate - b.passRate : null;
    return {
      taskId: t.id,
      title: t.title,
      category: t.category,
      cells,
      delta,
      flaky: cells.some((x) => x.n > 1 && x.passes > 0 && x.passes < x.n),
    };
  });
}

export function categoryBreakdown(arms: AnalysisArm[], tasks: AnalysisTask[], all: AnalysisRun[]) {
  const cats = [...new Set(tasks.map((t) => t.category))].sort();
  return cats.map((category) => {
    const ids = new Set(tasks.filter((t) => t.category === category).map((t) => t.id));
    return {
      category,
      cells: arms.map((a) => {
        const graded = all.filter((r) => r.armId === a.id && ids.has(r.taskId) && isGraded(r));
        return { armId: a.id, n: graded.length, passRate: graded.length ? graded.filter((r) => r.passed).length / graded.length : NaN };
      }),
    };
  });
}
