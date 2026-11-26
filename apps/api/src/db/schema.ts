import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type { AgentConfigSpec, GraderSpec, TaskSpec } from '@evals/shared';

export const suites = pgTable('suites', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  version: text('version').notNull(),
  contentHash: text('content_hash').notNull(),
  rootDir: text('root_dir').notNull(),
  defaults: jsonb('defaults').$type<{ passThreshold: number; timeoutSec: number; maxTurns: number }>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const tasks = pgTable(
  'tasks',
  {
    suiteId: text('suite_id')
      .notNull()
      .references(() => suites.id, { onDelete: 'cascade' }),
    id: text('id').notNull(),
    ord: integer('ord').notNull(),
    /** Fully resolved task (suite defaults applied). */
    spec: jsonb('spec').$type<ResolvedTask>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.suiteId, t.id] })],
);

export type ResolvedTask = TaskSpec & { passThreshold: number; timeoutSec: number; maxTurns: number };

export const agentConfigs = pgTable('agent_configs', {
  id: text('id').primaryKey(),
  spec: jsonb('spec').$type<AgentConfigSpec>().notNull(),
  specHash: text('spec_hash').notNull(),
  /** `file` configs are re-synced from /configs on boot; `api` configs are owned by the database. */
  source: text('source').$type<'file' | 'api'>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const experiments = pgTable('experiments', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  suiteId: text('suite_id').notNull(),
  suiteName: text('suite_name').notNull(),
  suiteHash: text('suite_hash').notNull(),
  status: text('status').$type<'queued' | 'running' | 'completed' | 'cancelled' | 'failed'>().notNull(),
  repeats: integer('repeats').notNull(),
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
});

export const experimentArms = pgTable(
  'experiment_arms',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    experimentId: uuid('experiment_id')
      .notNull()
      .references(() => experiments.id, { onDelete: 'cascade' }),
    configId: text('config_id').notNull(),
    label: text('label').notNull(),
    isBaseline: boolean('is_baseline').notNull(),
    ord: integer('ord').notNull(),
    /** Immutable copy of the config at experiment creation (reproducibility). */
    configSnapshot: jsonb('config_snapshot').$type<AgentConfigSpec & { specHash: string }>().notNull(),
  },
  (t) => [index('arms_experiment_idx').on(t.experimentId)],
);

export const runs = pgTable(
  'runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    experimentId: uuid('experiment_id')
      .notNull()
      .references(() => experiments.id, { onDelete: 'cascade' }),
    armId: uuid('arm_id')
      .notNull()
      .references(() => experimentArms.id, { onDelete: 'cascade' }),
    taskId: text('task_id').notNull(),
    /** Immutable copy of the task at experiment creation. */
    taskSnapshot: jsonb('task_snapshot').$type<ResolvedTask>().notNull(),
    repeatIndex: integer('repeat_index').notNull(),
    /** Interleaved order across arms/tasks so provider drift hits every arm equally. */
    schedOrder: integer('sched_order').notNull(),
    status: text('status').$type<'queued' | 'running' | 'passed' | 'failed' | 'error' | 'cancelled'>().notNull(),
    attempt: integer('attempt').notNull().default(0),
    availableAt: timestamp('available_at', { withTimezone: true }).notNull().defaultNow(),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    workerId: text('worker_id'),
    score: doublePrecision('score'),
    passed: boolean('passed'),
    errorKind: text('error_kind').$type<'infra' | 'timeout' | 'agent'>(),
    errorMessage: text('error_message'),
    exitCode: integer('exit_code'),
    finalText: text('final_text'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    costUsd: doublePrecision('cost_usd'),
    judgeCostUsd: doublePrecision('judge_cost_usd'),
    durationMs: integer('duration_ms'),
    toolCalls: integer('tool_calls').notNull().default(0),
    workspaceFiles: jsonb('workspace_files').$type<WorkspaceFile[]>(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('runs_queue_idx').on(t.status, t.availableAt, t.schedOrder),
    index('runs_experiment_idx').on(t.experimentId),
  ],
);

export interface WorkspaceFile {
  path: string;
  size: number;
  content: string | null;
  changed: boolean;
}

export const runEvents = pgTable(
  'run_events',
  {
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    /** Attempt the event belongs to; only the final attempt is shown by default. */
    attempt: integer('attempt').notNull(),
    seq: integer('seq').notNull(),
    type: text('type').notNull(),
    ts: timestamp('ts', { withTimezone: true }).notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.runId, t.attempt, t.seq] })],
);

export const graderResults = pgTable(
  'grader_results',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    idx: integer('idx').notNull(),
    type: text('type').notNull(),
    name: text('name').notNull(),
    weight: doublePrecision('weight').notNull(),
    required: boolean('required').notNull(),
    score: doublePrecision('score').notNull(),
    passed: boolean('passed').notNull(),
    reason: text('reason').notNull(),
    details: jsonb('details').$type<Record<string, unknown>>(),
    spec: jsonb('spec').$type<GraderSpec>().notNull(),
  },
  (t) => [index('grader_results_run_idx').on(t.runId)],
);

export const nowSql = sql`now()`;
