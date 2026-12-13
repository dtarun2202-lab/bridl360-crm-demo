import { Body, Controller, Get, HttpCode, Inject, Module, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentUser } from '../auth/decorators.js';
import type { AuthUser } from '../common/request.js';
import { KYSELY, type DB } from '../db/db.js';

const listSchema = z.object({
  /** Only alerts newer than this id (what the page already has). */
  after: z.coerce.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
});
const readSchema = z.union([
  z.strictObject({ ids: z.array(z.number().int().positive().max(Number.MAX_SAFE_INTEGER)).min(1).max(200) }),
  z.strictObject({ all: z.literal(true) }),
]);

/**
 * In-app alerts for the signed-in person. The page polls `GET ?after=<last id>`
 * every 30 seconds; the response also carries the unread count for the bell.
 */
@Controller('notifications')
export class NotificationsController {
  constructor(@Inject(KYSELY) private readonly db: DB) {}

  @Get()
  async list(@CurrentUser() u: AuthUser, @Query({ schema: listSchema }) q: z.infer<typeof listSchema>) {
    let sel = this.db
      .selectFrom('notifications')
      .select(['id', 'kind', 'lead_id', 'appointment_id', 'title', 'body', 'created_at', 'read_at'])
      .where('user_id', '=', u.id)
      .orderBy('id', 'desc');
    sel = q.after !== undefined ? sel.where('id', '>', q.after).limit(50) : sel.limit(30);
    const [items, unread] = await Promise.all([sel.execute(), this.unread(u.id)]);
    return { items, unread };
  }

  @Post('read')
  @HttpCode(200)
  async read(@CurrentUser() u: AuthUser, @Body({ schema: readSchema }) b: z.infer<typeof readSchema>) {
    let upd = this.db.updateTable('notifications').set({ read_at: new Date() }).where('user_id', '=', u.id).where('read_at', 'is', null);
    if ('ids' in b) upd = upd.where('id', 'in', b.ids);
    await upd.execute();
    return { unread: await this.unread(u.id) };
  }

  private async unread(userId: string) {
    const r = await this.db
      .selectFrom('notifications')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('user_id', '=', userId)
      .where('read_at', 'is', null)
      .executeTakeFirstOrThrow();
    return Number(r.n);
  }
}

@Module({ controllers: [NotificationsController] })
export class NotificationsModule {}
