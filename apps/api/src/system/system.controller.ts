import { execFile } from 'node:child_process';
import { Controller, Get, Header, Inject, Query } from '@nestjs/common';
import { Pool } from 'pg';
import { ENV, Env } from '../config/env';
import { PG_POOL } from '../db/db.module';
import { MetricsService } from '../metrics/metrics.service';
import { PricingService } from '../pricing/pricing.service';
import { RunnerService } from '../runner/runner.service';

let hermesVersion: Promise<string | null> | null = null;

function probeHermes(bin: string): Promise<string | null> {
  hermesVersion ??= new Promise((resolve) => {
    execFile(bin, ['--version'], { timeout: 20_000, env: { ...process.env, NO_COLOR: '1' } }, (err, stdout) => {
      if (err) {
        hermesVersion = null; // retry on next call
        resolve(null);
      } else resolve(stdout.trim().split('\n')[0] || 'unknown');
    });
  });
  return hermesVersion;
}

@Controller()
export class SystemController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly runner: RunnerService,
    private readonly metrics: MetricsService,
    private readonly pricing: PricingService,
  ) {}

  @Get('health')
  async health() {
    const db = await this.pool.query('select 1').then(() => true, () => false);
    const hermes = await probeHermes(this.env.HERMES_BIN);
    return {
      status: db ? 'ok' : 'degraded',
      db,
      hermes: { available: hermes !== null, version: hermes },
      openrouterKeyConfigured: !!this.env.OPENROUTER_API_KEY,
      runner: { enabled: this.env.RUNNER_ENABLED, concurrency: this.env.RUNNER_CONCURRENCY, active: this.runner.activeCount },
      judgeModel: this.env.JUDGE_MODEL,
      budgetUsd: this.env.EXPERIMENT_BUDGET_USD || null,
    };
  }

  @Get('metrics')
  @Header('Content-Type', 'text/plain; version=0.0.4')
  metricsText() {
    return this.metrics.registry.metrics();
  }

  /** Models with tool support and their prices, for the config editor's model picker. */
  @Get('models')
  async models(@Query('q') q?: string) {
    const all = await this.pricing.listModels();
    const needle = q?.toLowerCase();
    return all.filter((m) => !needle || m.id.toLowerCase().includes(needle)).slice(0, 500);
  }
}
