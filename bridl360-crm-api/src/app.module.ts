import { Controller, Get, Header, Inject, Module, ServiceUnavailableException } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { sql } from 'kysely';
import { AppointmentsModule } from './appointments/appointments.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { Public } from './auth/decorators.js';
import { CoreModule } from './common/core.module.js';
import { REDIS } from './common/tokens.js';
import { ENV, type Env } from './config/env.js';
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

/**
 * Settings the CRM page reads at start, served as a script (/config.js on the CRM's own host).
 * The website-form key only identifies the form; the website sends it from the browser too.
 */
@Controller('client-config')
class ClientConfigController {
  constructor(@Inject(ENV) private readonly env: Env) {}

  @Public()
  @Get()
  @Header('content-type', 'text/javascript; charset=utf-8')
  @Header('cache-control', 'no-store')
  script() {
    return `window.B360 = ${JSON.stringify({ siteKey: this.env.WEBSITE_FORM_KEY })};\n`;
  }
}

@Module({
  imports: [CoreModule, AuthModule, UsersModule, PropertiesModule, LeadsModule, IngestModule, AppointmentsModule, NotificationsModule, RecordingsModule],
  controllers: [HealthController, ClientConfigController],
})
export class AppModule {}
