import { Injectable } from '@nestjs/common';
import type { GraderSpec } from '@evals/shared';
import type { ResolvedTask } from '../db/schema';
import { describeGrader, grade, GradeContext, GraderOutcome } from './graders';
import { InfraError, JudgeService } from './judge.service';

export interface ScoredGrader extends GraderOutcome {
  index: number;
  spec: GraderSpec;
  name: string;
  weight: number;
  required: boolean;
}

export interface ScoreResult {
  score: number;
  passed: boolean;
  graders: ScoredGrader[];
  judgeCostUsd: number;
}

/** Weighted mean of grader scores; pass = score ≥ threshold AND every required grader passed. */
export function aggregate(graders: Pick<ScoredGrader, 'score' | 'weight' | 'required' | 'passed'>[], passThreshold: number) {
  const totalWeight = graders.reduce((a, g) => a + g.weight, 0);
  const score =
    totalWeight > 0
      ? graders.reduce((a, g) => a + g.score * g.weight, 0) / totalWeight
      : graders.reduce((a, g) => a + g.score, 0) / Math.max(1, graders.length);
  const requiredOk = graders.every((g) => !g.required || g.passed);
  return { score, passed: requiredOk && score >= passThreshold - 1e-9 };
}

@Injectable()
export class ScoringService {
  constructor(private readonly judge: JudgeService) {}

  async score(
    task: ResolvedTask,
    input: { finalText: string; workspaceDir: string; toolCalls: string[]; suiteDir: string },
  ): Promise<ScoreResult> {
    const ctx: GradeContext = {
      ...input,
      taskPrompt: task.prompt,
      judge: (j) => this.judge.judge(j),
    };
    const graders: ScoredGrader[] = [];
    // Sequential on purpose: command graders may depend on files and must not race each other.
    for (const [index, spec] of task.graders.entries()) {
      let outcome: GraderOutcome;
      try {
        outcome = await grade(spec, ctx);
      } catch (err) {
        if (err instanceof InfraError) throw err; // grading could not happen: retry the run, do not score it
        outcome = { score: 0, passed: false, reason: `grader error: ${(err as Error).message}` };
      }
      graders.push({ ...outcome, index, spec, name: describeGrader(spec), weight: spec.weight, required: spec.required });
    }
    const { score, passed } = aggregate(graders, task.passThreshold);
    const judgeCostUsd = graders.reduce((a, g) => a + (Number(g.details?.costUsd) || 0), 0);
    return { score, passed, graders, judgeCostUsd };
  }
}
