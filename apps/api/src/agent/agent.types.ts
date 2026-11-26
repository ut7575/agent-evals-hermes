import type { AgentConfigSpec } from '@evals/shared';
import type { ResolvedTask } from '../db/schema';

export type AgentEventType = 'system' | 'text' | 'tool_use' | 'tool_result' | 'result' | 'stderr' | 'platform' | 'transcript';

export interface AgentEvent {
  type: AgentEventType;
  ts: Date;
  payload: Record<string, unknown>;
}

export interface AgentRunRequest {
  runId: string;
  prompt: string;
  config: AgentConfigSpec;
  maxTurns: number;
  timeoutSec: number;
  /** Isolated HERMES_HOME (config, memories, skills, sessions) for this run only. */
  homeDir: string;
  /** Agent's working directory; fixtures are copied here and graders inspect it afterwards. */
  workspaceDir: string;
  signal: AbortSignal;
  onEvent: (e: AgentEvent) => void;
  /** Only the offline mock agent reads this (to fabricate answers); real agents see just the prompt. */
  task: ResolvedTask;
}

export interface AgentRunResult {
  finalText: string;
  exitCode: number | null;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  toolCalls: string[];
  timedOut: boolean;
  cancelled: boolean;
  /** Error reported by the agent/process, if any. */
  error: string | null;
  /** True when the process ended without the terminal `result` record (crash / kill). */
  incomplete: boolean;
  stderrTail: string;
}

export interface AgentAdapter {
  readonly name: string;
  run(req: AgentRunRequest): Promise<AgentRunResult>;
}
