import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { Redis } from 'ioredis';
import { ENV, loadEnv, type Env } from '../config/env.js';
import { createDb, KYSELY, type DB } from '../db/db.js';
import { AuditService } from './audit.service.js';
import { MailerService } from './mailer.service.js';
import { RateLimiter } from './rate-limit.js';
import { REDIS } from './tokens.js';

export { REDIS };

@Injectable()
class ConnectionCloser implements OnApplicationShutdown {
  constructor(
    @Inject(KYSELY) private readonly db: DB,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}
  async onApplicationShutdown() {
    await Promise.allSettled([this.db.destroy(), this.redis.quit()]);
  }
}

/** Shared infrastructure, available to every module without importing it. */
@Global()
@Module({
  providers: [
    { provide: ENV, useFactory: () => loadEnv() },
    {
      provide: KYSELY,
      inject: [ENV],
      useFactory: (env: Env) => createDb(env.DATABASE_URL, env.DATABASE_POOL_MAX),
    },
    {
      provide: REDIS,
      inject: [ENV],
      useFactory: (env: Env) => new Redis(env.REDIS_URL, { maxRetriesPerRequest: 3, enableAutoPipelining: true }),
    },
    RateLimiter,
    AuditService,
    MailerService,
    ConnectionCloser,
  ],
  exports: [ENV, KYSELY, REDIS, RateLimiter, AuditService, MailerService],
})
export class CoreModule {}
