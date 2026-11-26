import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client';

/** Prometheus metrics exposed at GET /api/metrics. */
@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  readonly runsFinished = new Counter({
    name: 'evals_runs_finished_total',
    help: 'Agent runs that reached a terminal state',
    labelNames: ['status', 'error_kind', 'model'] as const,
    registers: [this.registry],
  });
  readonly runRetries = new Counter({
    name: 'evals_run_retries_total',
    help: 'Runs re-queued after a transient infrastructure failure',
    labelNames: ['model'] as const,
    registers: [this.registry],
  });
  readonly runDuration = new Histogram({
    name: 'evals_run_duration_seconds',
    help: 'Wall-clock duration of agent runs',
    labelNames: ['model'] as const,
    buckets: [5, 10, 20, 40, 60, 120, 240, 480, 900],
    registers: [this.registry],
  });
  readonly tokens = new Counter({
    name: 'evals_tokens_total',
    help: 'Tokens consumed by agent runs',
    labelNames: ['model', 'direction'] as const,
    registers: [this.registry],
  });
  readonly costUsd = new Counter({
    name: 'evals_cost_usd_total',
    help: 'Estimated spend (agent + judge), USD',
    labelNames: ['model'] as const,
    registers: [this.registry],
  });
  readonly activeRuns = new Gauge({
    name: 'evals_active_runs',
    help: 'Agent processes currently running on this worker',
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry });
  }
}
