import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';
import { ErrorsFilter } from './common/errors.filter';
import { loadEnv } from './config/env';

async function bootstrap() {
  const env = loadEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new ErrorsFilter());
  app.useBodyParser('json', { limit: '50mb' }); // experiment bundles can be large
  app.enableShutdownHooks();
  await app.listen(env.PORT, '0.0.0.0');
  app.get(Logger).log(`Agent Evals listening on http://localhost:${env.PORT}`);
}

void bootstrap();
