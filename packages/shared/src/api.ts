/** Response shapes of the HTTP API, shared by the NestJS backend and the Vue frontend. */

export type RunStatus = 'queued' | 'running' | 'passed' | 'failed' | 'error' | 'cancelled';
/** `infra`: provider/process failure (retried, excluded from stats). `timeout` counts as an agent failure. */
export type RunErrorKind = 'infra' | 'timeout' | 'agent' | null;
export type ExperimentStatus = 'queued' | 'running' | 'completed' | 'cancelled' | 'failed';

export interface SuiteSummary {
  id: string;
  name: string;
  description: string;
  version: string;
  contentHash: string;
  taskCount: number;
  categories: string[];
  updatedAt: string;
}

export interface TaskDto {
  id: string;
  suiteId: string;
  title: string;
  category: string;
  tags: string[];
  rationale: string | null;
  prompt: string;
  fixtures: { path: string; from?: string; content?: string }[];
  graders: Record<string, unknown>[];
  passThreshold: number;
  timeoutSec: number;
  maxTurns: number;
}

export interface SuiteDetail extends SuiteSummary {
  tasks: TaskDto[];
}

export interface AgentConfigDto {
  id: string;
  name: string;
  description: string;
  provider: 'openrouter' | 'mock';
  model: string;
  toolsets: string[];
  skills: string[];
  preloadSkills: boolean;
  memory: { enabled: boolean; notes: string[]; userProfile: string[] };
  maxTurns?: number;
  mockSkill?: number;
  /** Hash of the normalised spec; experiments snapshot the spec so edits never rewrite history. */
  specHash: string;
  source: 'file' | 'api';
  updatedAt: string;
}

export interface SkillDto {
  name: string;
  description: string;
  body: string;
}

export interface Interval {
  estimate: number;
  low: number;
  high: number;
}

export interface ArmStats {
  armId: string;
  configId: string;
  label: string;
  isBaseline: boolean;
  /** Runs that produced a gradeable result (excludes infra errors / cancelled). */
  n: number;
  passes: number;
  /** Wilson 95% interval on run-level pass rate. */
  passRate: Interval;
  /** Mean weighted score, 95% task-clustered bootstrap interval. */
  meanScore: Interval;
  costUsd: { total: number; perRun: number };
  tokens: { input: number; output: number; perRun: number };
  latencyMs: { p50: number; p95: number };
  toolCalls: { mean: number };
  infraErrors: number;
  timeouts: number;
}

export type Verdict = 'better' | 'worse' | 'no_detectable_difference' | 'insufficient_data';

export interface Comparison {
  baselineArmId: string;
  candidateArmId: string;
  /** Tasks with ≥1 graded run in both arms. */
  pairedTasks: number;
  /** Candidate minus baseline mean per-task pass rate, paired cluster-bootstrap 95% CI. */
  passRateDelta: Interval;
  scoreDelta: Interval;
  /** Two-sided paired sign-flip permutation test on per-task pass-rate differences. */
  pValue: number;
  /** Holm-adjusted when there are several candidate arms. */
  pValueAdjusted: number;
  verdict: Verdict;
  /** Plain-English explanation of the verdict and its confidence. */
  summary: string;
  wins: number;
  losses: number;
  ties: number;
  /** Smallest pass-rate delta this design could reliably detect (80% power, α=0.05), approx. */
  minDetectableEffect: number;
  costDeltaPerRunUsd: number;
  latencyDeltaP50Ms: number;
}

export interface TaskArmCell {
  armId: string;
  n: number;
  passes: number;
  passRate: number;
  meanScore: number;
  runIds: string[];
}

export interface TaskBreakdownRow {
  taskId: string;
  title: string;
  category: string;
  cells: TaskArmCell[];
  /** Candidate-vs-baseline delta for the first candidate (for sorting / highlighting). */
  delta: number | null;
  /** At least one arm neither always passes nor always fails across repeats. */
  flaky: boolean;
}

export interface ExperimentArmDto {
  id: string;
  configId: string;
  label: string;
  isBaseline: boolean;
  configSnapshot: AgentConfigDto;
}

export interface ExperimentSummary {
  id: string;
  name: string;
  suiteId: string;
  suiteName: string;
  status: ExperimentStatus;
  repeats: number;
  arms: { id: string; label: string; isBaseline: boolean }[];
  progress: { total: number; done: number; running: number; queued: number; errors: number };
  costUsd: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  headline: { verdict: Verdict; delta: number } | null;
}

export interface ExperimentDetail extends Omit<ExperimentSummary, 'arms'> {
  notes: string | null;
  suiteHash: string;
  arms: ExperimentArmDto[];
  stats: ArmStats[];
  comparisons: Comparison[];
  tasks: TaskBreakdownRow[];
  categories: { category: string; cells: { armId: string; passRate: number; n: number }[] }[];
}

export interface CostEstimate {
  runs: number;
  perArm: { configId: string; model: string; runs: number; estUsd: number; pricePerMInput: number | null; pricePerMOutput: number | null }[];
  totalUsd: number;
  assumptions: string;
  budgetUsd: number | null;
  withinBudget: boolean;
}

export interface GraderResultDto {
  id: string;
  index: number;
  type: string;
  name: string;
  weight: number;
  required: boolean;
  score: number;
  passed: boolean;
  reason: string;
  details: Record<string, unknown> | null;
}

export interface RunEventDto {
  seq: number;
  type: 'system' | 'text' | 'tool_use' | 'tool_result' | 'result' | 'stderr' | 'platform' | 'transcript';
  ts: string;
  payload: Record<string, unknown>;
}

export interface RunSummary {
  id: string;
  experimentId: string;
  armId: string;
  armLabel: string;
  taskId: string;
  taskTitle: string;
  repeatIndex: number;
  status: RunStatus;
  score: number | null;
  passed: boolean | null;
  errorKind: RunErrorKind;
  durationMs: number | null;
  costUsd: number | null;
  toolCalls: number;
}

export interface RunDetail extends RunSummary {
  attempt: number;
  prompt: string;
  finalText: string | null;
  exitCode: number | null;
  errorMessage: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  startedAt: string | null;
  finishedAt: string | null;
  model: string;
  graders: GraderResultDto[];
  events: RunEventDto[];
  /** Files present in the workspace after the run (text files, truncated). */
  workspaceFiles: { path: string; size: number; content: string | null; changed: boolean }[];
  task: TaskDto;
  config: AgentConfigDto;
  /** Same task, other arms / repeats in this experiment, for side-by-side inspection. */
  siblings: RunSummary[];
}

export interface Paginated<T> {
  items: T[];
  total: number;
}
