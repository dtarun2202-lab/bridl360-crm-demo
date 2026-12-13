import { Controller, Get, Inject, Module, ServiceUnavailableException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { sql } from 'kysely';
import { AppointmentsModule } from './appointments/appointments.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { Public } from './auth/decorators.js';
import { CoreModule } from './common/core.module.js';
import { REDIS } from './common/tokens.js';
import { KYSELY, type DB } from './db/db.js';
import { IngestModule } from './ingest/ingest.module.js';
import { LeadsModule } from './leads/leads.controller.js';
import { RecordingsModule } from './recordings/recordings.controller.js';
import { NotificationsModule } from './notifications/notifications.controller.js';
import { PropertiesModule } from './properties/properties.controller.js';
import { UsersModule } from './users/users.controller.js';

@Controller('health')
class HealthController {
  constructor(
    @Inject(KYSELY) private readonly db: DB,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** For the load balancer: is this instance able to serve requests? */
  @Public()
  @Get()
  async check() {
    const [db, redis] = await Promise.allSettled([sql`select 1`.execute(this.db), this.redis.ping()]);
    const status = { database: db.status === 'fulfilled', redis: redis.status === 'fulfilled' };
    if (!status.database || !status.redis) throw new ServiceUnavailableException(status);
    return { ok: true, ...status };
  }
}

@Module({
  imports: [CoreModule, AuthModule, UsersModule, PropertiesModule, LeadsModule, IngestModule, AppointmentsModule, NotificationsModule, RecordingsModule],
  controllers: [HealthController],
})
export class AppModule {}
