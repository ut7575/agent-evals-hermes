import * as path from 'node:path';
import { Global, Inject, Injectable, Logger, Module, OnApplicationShutdown } from '@nestjs/common';
import { drizzle, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { ENV, Env } from '../config/env';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;
export const DB = Symbol('DB');
export const PG_POOL = Symbol('PG_POOL');

@Injectable()
class PoolCloser implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}
  async onApplicationShutdown() {
    await this.pool.end();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ENV],
      useFactory: async (env: Env) => {
        const logger = new Logger('Database');
        const pool = new Pool({ connectionString: env.DATABASE_URL, max: Math.max(10, env.RUNNER_CONCURRENCY * 2 + 4) });
        // Postgres may still be starting when the container boots: retry instead of crash-looping.
        for (let attempt = 1; ; attempt++) {
          try {
            await pool.query('select 1');
            break;
          } catch (err) {
            if (attempt >= 30) throw err;
            logger.warn(`database not ready (${(err as Error).message}); retry ${attempt}/30`);
            await new Promise((r) => setTimeout(r, 1000));
          }
        }
        return pool;
      },
    },
    {
      provide: DB,
      inject: [PG_POOL],
      useFactory: async (pool: Pool) => {
        const db = drizzle(pool, { schema });
        await migrate(db, { migrationsFolder: path.join(__dirname, 'migrations') });
        new Logger('Database').log('migrations applied');
        return db;
      },
    },
    PoolCloser,
  ],
  exports: [DB, PG_POOL],
})
export class DbModule {}
