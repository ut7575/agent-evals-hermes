import type {
  AgentConfigDto,
  CostEstimate,
  CreateExperimentInput,
  ExperimentDetail,
  ExperimentSummary,
  RunDetail,
  RunSummary,
  SkillDto,
  SuiteDetail,
  SuiteSummary,
} from '@evals/shared';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly details: string[] = [],
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const msg = Array.isArray(data?.message) ? data.message.join('; ') : (data?.message ?? res.statusText);
    throw new ApiError(msg, res.status, data?.errors ?? []);
  }
  return data as T;
}

export interface Health {
  status: string;
  db: boolean;
  hermes: { available: boolean; version: string | null };
  openrouterKeyConfigured: boolean;
  runner: { enabled: boolean; concurrency: number; active: number };
  judgeModel: string;
  budgetUsd: number | null;
}

export const api = {
  health: () => request<Health>('GET', '/health'),
  suites: () => request<SuiteSummary[]>('GET', '/suites'),
  suite: (id: string) => request<SuiteDetail>('GET', `/suites/${encodeURIComponent(id)}`),
  configs: () => request<AgentConfigDto[]>('GET', '/configs'),
  createConfig: (c: unknown) => request<AgentConfigDto>('POST', '/configs', c),
  updateConfig: (id: string, c: unknown) => request<AgentConfigDto>('PUT', `/configs/${encodeURIComponent(id)}`, c),
  deleteConfig: (id: string) => request<void>('DELETE', `/configs/${encodeURIComponent(id)}`),
  skills: () => request<SkillDto[]>('GET', '/skills'),
  models: (q?: string) =>
    request<{ id: string; inputPerM: number; outputPerM: number; contextLength: number | null }[]>(
      'GET',
      `/models${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    ),
  reloadCatalog: () => request<{ suites: number; configs: number; skills: number }>('POST', '/catalog/reload'),
  experiments: () => request<ExperimentSummary[]>('GET', '/experiments'),
  experiment: (id: string) => request<ExperimentDetail>('GET', `/experiments/${id}`),
  estimate: (e: CreateExperimentInput) => request<CostEstimate>('POST', '/experiments/estimate', e),
  createExperiment: (e: CreateExperimentInput) => request<{ id: string }>('POST', '/experiments', e),
  cancelExperiment: (id: string) => request<void>('POST', `/experiments/${id}/cancel`),
  retryErrors: (id: string) => request<{ requeued: number }>('POST', `/experiments/${id}/retry-errors`),
  deleteExperiment: (id: string) => request<void>('DELETE', `/experiments/${id}`),
  runs: (experimentId: string, q: { taskId?: string; armId?: string } = {}) =>
    request<RunSummary[]>('GET', `/experiments/${experimentId}/runs?${new URLSearchParams(q as Record<string, string>)}`),
  run: (id: string) => request<RunDetail>('GET', `/runs/${id}`),
};
