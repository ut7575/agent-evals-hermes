import * as fs from 'node:fs';
import * as path from 'node:path';
import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ENV, Env } from '../config/env';
import { ExperimentsService } from './experiments.service';

/**
 * Imports experiment bundles committed under /results on boot (idempotent), so a fresh install
 * shows the documented real experiment without spending anything.
 */
@Injectable()
export class ResultsSeeder implements OnApplicationBootstrap {
  private readonly logger = new Logger(ResultsSeeder.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly experiments: ExperimentsService,
  ) {}

  async onApplicationBootstrap() {
    const dir = path.join(this.env.CATALOG_DIR, 'results');
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      try {
        const bundle = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        const r = await this.experiments.importBundle(bundle);
        if (r.imported) this.logger.log(`imported results/${f} as experiment ${r.id}`);
      } catch (err) {
        this.logger.warn(`could not import results/${f}: ${(err as Error).message}`);
      }
    }
  }
}
