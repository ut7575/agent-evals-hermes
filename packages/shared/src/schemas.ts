import { z } from 'zod';

/**
 * Definitions authored by humans (YAML files under /suites and /configs, or via the API).
 * These schemas are the single source of truth for validation on both the API and the UI.
 */

const slug = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9][a-z0-9._-]*$/, 'lowercase letters, digits, ".", "_" and "-" only');

/** Every grader may read the agent's final answer (default) or a file the agent left in its workspace. */
const graderBase = {
  name: z.string().max(120).optional(),
  /** Relative weight in the task score (weighted mean of grader scores). */
  weight: z.number().min(0).default(1),
  /** A required grader that fails forces the run to fail, whatever the weighted score. */
  required: z.boolean().default(false),
};
const target = {
  /** Workspace-relative file to grade instead of the final answer. */
  file: z.string().min(1).optional(),
};

export const GraderSpecSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('contains'),
    ...graderBase,
    ...target,
    value: z.union([z.string(), z.array(z.string()).min(1)]),
    /** all = every value must appear; any = at least one. Partial credit = fraction found when mode=all. */
    mode: z.enum(['all', 'any']).default('all'),
    caseSensitive: z.boolean().default(false),
  }),
  z.object({
    type: z.literal('not_contains'),
    ...graderBase,
    ...target,
    value: z.union([z.string(), z.array(z.string()).min(1)]),
    caseSensitive: z.boolean().default(false),
  }),
  z.object({
    type: z.literal('regex'),
    ...graderBase,
    ...target,
    pattern: z.string().min(1),
    flags: z.string().regex(/^[gimsuy]*$/).default('i'),
  }),
  z.object({
    type: z.literal('exact'),
    ...graderBase,
    ...target,
    value: z.string(),
    /** Normalisation applied to both sides before comparison. */
    normalize: z.array(z.enum(['trim', 'lowercase', 'collapse_whitespace'])).default(['trim']),
  }),
  z.object({
    type: z.literal('numeric'),
    ...graderBase,
    ...target,
    value: z.number(),
    /** Absolute tolerance. */
    tolerance: z.number().min(0).default(0),
    /** Regex with one capture group locating the number. Defaults to `ANSWER: <n>`, falling back to the last number. */
    pattern: z.string().optional(),
  }),
  z.object({
    type: z.literal('json'),
    ...graderBase,
    ...target,
    /** Dot-paths that must equal the expected value (numbers compared with `tolerance`). */
    expect: z.record(z.string(), z.unknown()).default({}),
    tolerance: z.number().min(0).default(0),
  }),
  z.object({
    type: z.literal('file_exists'),
    ...graderBase,
    path: z.string().min(1),
  }),
  z.object({
    type: z.literal('command'),
    ...graderBase,
    /** Shell command executed inside the run's workspace after the agent finishes. Suite authors are trusted. */
    run: z.string().min(1),
    expectExitCode: z.number().int().default(0),
    timeoutSec: z.number().int().min(1).max(600).default(60),
  }),
  z.object({
    type: z.literal('tool_called'),
    ...graderBase,
    /** Tool name, e.g. `terminal`, `read_file`, `skill_view`, `memory`. */
    tool: z.string().min(1),
    min: z.number().int().min(0).default(1),
    max: z.number().int().min(0).optional(),
  }),
  z.object({
    type: z.literal('tool_budget'),
    ...graderBase,
    /** Score decays linearly from 1 at `maxCalls` to 0 at 2*maxCalls. */
    maxCalls: z.number().int().min(1),
  }),
  z.object({
    type: z.literal('llm_judge'),
    ...graderBase,
    ...target,
    rubric: z.string().min(10),
    model: z.string().optional(),
    /** Judge score (0-1) at or above which the grader passes. */
    passScore: z.number().min(0).max(1).default(0.7),
  }),
]);
export type GraderSpec = z.infer<typeof GraderSpecSchema>;
export type GraderType = GraderSpec['type'];

export const FixtureSchema = z
  .object({
    /** Destination, relative to the run workspace. */
    path: z.string().min(1),
    /** Source file, relative to the suite directory. */
    from: z.string().min(1).optional(),
    content: z.string().optional(),
  })
  .refine((f) => (f.from === undefined) !== (f.content === undefined), {
    message: 'fixture needs exactly one of `from` or `content`',
  });
export type Fixture = z.infer<typeof FixtureSchema>;

export const TaskSpecSchema = z.object({
  id: slug,
  title: z.string().min(1).max(200),
  category: z.string().min(1).max(60).default('general'),
  tags: z.array(z.string()).default([]),
  /** What the task exercises, shown in the UI to explain why it exists. */
  rationale: z.string().optional(),
  prompt: z.string().min(1),
  fixtures: z.array(FixtureSchema).default([]),
  graders: z.array(GraderSpecSchema).min(1),
  /** Weighted score at/above which the run passes. Default 1 = every grader must pass. */
  passThreshold: z.number().min(0).max(1).optional(),
  timeoutSec: z.number().int().min(10).max(3600).optional(),
  maxTurns: z.number().int().min(1).max(200).optional(),
});
export type TaskSpec = z.infer<typeof TaskSpecSchema>;

export const SuiteSpecSchema = z.object({
  id: slug,
  name: z.string().min(1),
  description: z.string().default(''),
  version: z.string().default('1'),
  defaults: z
    .object({
      passThreshold: z.number().min(0).max(1).default(1),
      timeoutSec: z.number().int().min(10).max(3600).default(300),
      maxTurns: z.number().int().min(1).max(200).default(25),
    })
    .prefault({}),
});
export type SuiteSpec = z.infer<typeof SuiteSpecSchema>;

export const KNOWN_TOOLSETS = [
  'file',
  'terminal',
  'skills',
  'memory',
  'code_execution',
  'todo',
  'web',
  'search',
  'session_search',
] as const;

export const AgentConfigSpecSchema = z
  .object({
    id: slug,
    name: z.string().min(1).max(120),
    description: z.string().default(''),
    /** `openrouter` drives real Hermes runs. `mock` is a deterministic offline agent for tests and demos. */
    provider: z.enum(['openrouter', 'mock']).default('openrouter'),
    /** Provider model id, e.g. `anthropic/claude-haiku-5.5`. */
    model: z.string().min(1),
    toolsets: z.array(z.string().min(1)).default(['file', 'terminal']),
    /** Skill names from the /skills library installed into the agent's HERMES_HOME. */
    skills: z.array(slug).default([]),
    /** true: inject skills into the prompt up-front (`-s`). false: agent discovers them via the `skills` toolset. */
    preloadSkills: z.boolean().default(false),
    memory: z
      .object({
        enabled: z.boolean().default(false),
        /** Entries pre-written to MEMORY.md (agent notes) before every run. */
        notes: z.array(z.string().min(1)).default([]),
        /** Entries pre-written to USER.md (user profile) before every run. */
        userProfile: z.array(z.string().min(1)).default([]),
      })
      .prefault({}),
    /** Overrides the task/suite max tool-calling iterations. */
    maxTurns: z.number().int().min(1).max(200).optional(),
    /** Mock provider only: probability a run "solves" a task. */
    mockSkill: z.number().min(0).max(1).optional(),
  })
  .superRefine((c, ctx) => {
    if (c.skills.length > 0 && !c.preloadSkills && !c.toolsets.includes('skills')) {
      ctx.addIssue({
        code: 'custom',
        path: ['toolsets'],
        message: 'skills that are not preloaded need the `skills` toolset so the agent can discover them',
      });
    }
    if (c.memory.enabled && !c.toolsets.includes('memory')) {
      ctx.addIssue({ code: 'custom', path: ['toolsets'], message: 'memory.enabled requires the `memory` toolset' });
    }
  });
export type AgentConfigSpec = z.infer<typeof AgentConfigSpecSchema>;
export type AgentConfigInput = z.input<typeof AgentConfigSpecSchema>;

export const CreateExperimentSchema = z
  .object({
    name: z.string().min(1).max(200),
    suiteId: z.string().min(1),
    /** Agent config ids; each becomes an arm. */
    configIds: z.array(z.string().min(1)).min(2).max(6),
    /** Arm everyone else is compared against. Defaults to the first config. */
    baselineConfigId: z.string().min(1).optional(),
    /** Independent attempts per (task, config); agents are stochastic, repeats separate signal from noise. */
    repeats: z.number().int().min(1).max(20).default(3),
    /** Optional subset of task ids. */
    taskIds: z.array(z.string()).optional(),
    notes: z.string().max(5000).optional(),
  })
  .refine((e) => new Set(e.configIds).size === e.configIds.length, { message: 'configIds must be unique' })
  .refine((e) => !e.baselineConfigId || e.configIds.includes(e.baselineConfigId), {
    message: 'baselineConfigId must be one of configIds',
  });
export type CreateExperimentInput = z.input<typeof CreateExperimentSchema>;
