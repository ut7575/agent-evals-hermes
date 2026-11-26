import * as fs from 'node:fs';
import { DynamicModule, Global, Module } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';
import { LoggerModule } from 'nestjs-pino';
import { CatalogController } from './catalog/catalog.controller';
import { CatalogService } from './catalog/catalog.service';
import { ENV, loadEnv } from './config/env';
import { DbModule } from './db/db.module';
import { ExperimentsController } from './experiments/experiments.controller';
import { ExperimentsService } from './experiments/experiments.service';
import { ResultsSeeder } from './experiments/results-seeder';
import { RunsService } from './experiments/runs.service';
import { MetricsService } from './metrics/metrics.service';
import { PricingService } from './pricing/pricing.service';
import { RunnerService } from './runner/runner.service';
import { JudgeService } from './scoring/judge.service';
import { ScoringService } from './scoring/scoring.service';
import { SystemController } from './system/system.controller';

@Global()
@Module({ providers: [{ provide: ENV, useFactory: () => loadEnv() }], exports: [ENV] })
class EnvModule {}

function staticWeb(): DynamicModule[] {
  const env = loadEnv();
  if (!fs.existsSync(env.WEB_DIST_DIR)) return [];
  return [ServeStaticModule.forRoot({ rootPath: env.WEB_DIST_DIR, exclude: ['/api/{*path}'] })];
}

@Module({
  imports: [
    EnvModule,
    LoggerModule.forRoot({
      pinoHttp: {
        level: loadEnv().LOG_LEVEL,
        transport: loadEnv().NODE_ENV === 'production' ? undefined : { target: 'pino-pretty', options: { singleLine: true } },
        // Polling endpoints would drown the log.
        autoLogging: { ignore: (req) => req.method === 'GET' },
        redact: ['req.headers.authorization', 'req.headers.cookie'],
      },
    }),
    DbModule,
    ...staticWeb(),
  ],
  controllers: [CatalogController, ExperimentsController, SystemController],
  providers: [
    CatalogService,
    PricingService,
    JudgeService,
    ScoringService,
    MetricsService,
    RunnerService,
    ExperimentsService,
    RunsService,
    ResultsSeeder,
  ],
})
export class AppModule {}
