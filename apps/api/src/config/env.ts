import * as path from 'node:path';
import { z } from 'zod';

/** Repo root: in Docker the app lives at /app; locally apps/api is two levels below the root. */
const defaultRoot = path.resolve(__dirname, '..', '..', '..', '..');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  DATABASE_URL: z.string().default('postgres://evals:evals@localhost:5432/evals'),
  OPENROUTER_API_KEY: z.string().optional().transform((v) => (v ? v.trim() : undefined)),
  OPENROUTER_BASE_URL: z.string().default('https://openrouter.ai/api/v1'),
  /** Where suites/, configs/, skills/ live. */
  CATALOG_DIR: z.string().default(defaultRoot),
  /** Scratch space for per-run sandboxes (HERMES_HOME + workspace). */
  DATA_DIR: z.string().default(path.join(defaultRoot, '.data')),
  /** Built Vue app served by the API in production. */
  WEB_DIST_DIR: z.string().default(path.join(defaultRoot, 'apps', 'web', 'dist')),
  /** `hermes` CLI, used only to report the installed version. */
  HERMES_BIN: z.string().default('hermes'),
  /** Python interpreter of the Hermes install (its venv) and the in-process driver script. */
  HERMES_PYTHON: z.string().default(process.platform === 'win32' ? 'python' : 'python3'),
  HERMES_DRIVER: z.string().default(path.join(defaultRoot, 'runtime', 'hermes_driver.py')),
  RUNNER_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  RUNNER_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
  RUN_TIMEOUT_SEC: z.coerce.number().int().min(10).default(300),
  RUN_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  /** Keep per-run sandbox directories after grading (debugging). */
  KEEP_SANDBOXES: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  JUDGE_MODEL: z.string().default('openai/gpt-5-mini'),
  EXPERIMENT_BUDGET_USD: z.coerce.number().min(0).default(10),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | undefined;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (cached && source === process.env) return cached;
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment:\n${issues}`);
  }
  if (source === process.env) cached = parsed.data;
  return parsed.data;
}

export const ENV = Symbol('ENV');
