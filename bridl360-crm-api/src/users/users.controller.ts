import { randomBytes } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Inject, Module, NotFoundException, Param, Patch, Post, Req } from '@nestjs/common';
import { z } from 'zod';
import { KYSELY, type DB } from '../db/db.js';
import { USER_ROLES } from '../db/schema.js';
import { AuditService } from '../common/audit.service.js';
import { normalizePhone } from '../common/phone.js';
import { clientInfo, type AuthUser, type RequestWithUser } from '../common/request.js';
import { AuthModule } from '../auth/auth.module.js';
import { AuthService } from '../auth/auth.service.js';
import { PasswordLinksService, type IssuedLink } from '../auth/password-links.service.js';
import { RateLimit } from '../common/rate-limit.js';
import { CurrentUser, Roles } from '../auth/decorators.js';
import { hashPassword, passwordProblem } from '../auth/password.js';

const password = z.string().superRefine((pw, ctx) => {
  const problem = passwordProblem(pw);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});

const createUserSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  phone: z.string().max(30).optional(),
  role: z.enum(USER_ROLES),
  /** Leave out to send an invitation, so the person chooses their own password. */
  password: password.optional(),
  receivesLeads: z.boolean().default(true),
});

const updateUserSchema = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  phone: z.string().max(30).nullable().optional(),
  role: z.enum(USER_ROLES).optional(),
  active: z.boolean().optional(),
  receivesLeads: z.boolean().optional(),
  password: password.optional(),
});

const PUBLIC_COLUMNS = ['id', 'name', 'email', 'phone', 'role', 'active', 'receives_leads', 'last_login_at', 'password_set_at', 'created_at'] as const;

/** The link goes back to the admin only while email isn't set up, so they can pass it on themselves. */
const linkResult = (l: IssuedLink) => ({ emailed: l.emailed, expiresAt: l.expiresAt, ...(!l.emailed && { link: l.url }) });

@Controller('users')
export class UsersController {
  constructor(
    @Inject(KYSELY) private readonly db: DB,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(PasswordLinksService) private readonly links: PasswordLinksService,
  ) {}

  /** Everyone can see the team list (needed to show who a lead is assigned to). */
  @Get()
  list() {
    return this.db.selectFrom('users').select(PUBLIC_COLUMNS).orderBy('name').execute();
  }

  /** Salespeople who asked to join and are waiting for their code. */
  @Roles('admin')
  @Get('signup-requests')
  signupRequests() {
    return this.db
      .selectFrom('signup_requests')
      .select(['id', 'name', 'email', 'phone', 'code', 'attempts', 'expires_at', 'created_at'])
      .where('expires_at', '>', new Date())
      .orderBy('created_at', 'desc')
      .execute();
  }

  @Roles('admin')
  @Delete('signup-requests/:id')
  @HttpCode(204)
  async rejectSignup(@Param('id', { schema: z.uuid() }) id: string, @CurrentUser() me: AuthUser, @Req() req: RequestWithUser) {
    const r = await this.db.deleteFrom('signup_requests').where('id', '=', id).returning(['email']).executeTakeFirst();
    if (!r) throw new NotFoundException('This request is no longer waiting.');
    await this.db.updateTable('notifications').set({ read_at: new Date() }).where('kind', '=', 'signup_request').where('dedupe_key', 'like', `signup:${id}:%`).where('read_at', 'is', null).execute();
    await this.audit.log({ actorId: me.id, action: 'user.signup_rejected', entity: 'signup_request', entityId: id, ...clientInfo(req), data: { email: r.email } });
  }

  @Roles('admin')
  @Post()
  async create(
    @Body({ schema: createUserSchema }) b: z.infer<typeof createUserSchema>,
    @CurrentUser() me: AuthUser,
    @Req() req: RequestWithUser,
  ) {
    const phone = b.phone ? normalizePhone(b.phone) : null;
    if (b.phone && !phone) throw new BadRequestException('phone: not a valid phone number');
    const created = await this.db
      .insertInto('users')
      .values({
        name: b.name, email: b.email, phone, role: b.role, receives_leads: b.receivesLeads,
        // An invited person gets a random password nobody knows until they choose their own.
        password_hash: await hashPassword(b.password ?? randomBytes(32).toString('base64url')),
        password_set_at: b.password ? new Date() : null,
      })
      .onConflict((oc) => oc.column('email').doNothing())
      .returning(PUBLIC_COLUMNS)
      .executeTakeFirst();
    if (!created) throw new ConflictException('A user with this email already exists.');
    await this.audit.log({ actorId: me.id, action: 'user.create', entity: 'user', entityId: created.id, ...clientInfo(req), data: { role: b.role, invited: !b.password } });
    if (b.password) return created;
    return { ...created, invite: linkResult(await this.links.issue(created, 'invite', me.id)) };
  }

  /**
   * Sends someone a link to choose a new password (or re-sends their invitation).
   * Their current password keeps working until they use the link.
   */
  @Roles('admin')
  @RateLimit({ limit: 20, windowSec: 3600, by: 'user' })
  @Post(':id/password-link')
  @HttpCode(200)
  async passwordLink(@Param('id', { schema: z.uuid() }) id: string, @CurrentUser() me: AuthUser, @Req() req: RequestWithUser) {
    const user = await this.db.selectFrom('users').select(['id', 'name', 'email', 'active', 'password_set_at']).where('id', '=', id).executeTakeFirst();
    if (!user) throw new NotFoundException('User not found.');
    if (!user.active) throw new BadRequestException('Reactivate this account first.');
    const purpose = user.password_set_at ? 'reset' : 'invite';
    const link = await this.links.issue(user, purpose, me.id);
    await this.audit.log({ actorId: me.id, action: `user.${purpose}_link_sent`, entity: 'user', entityId: id, ...clientInfo(req) });
    return { purpose, ...linkResult(link) };
  }

  @Roles('admin')
  @Patch(':id')
  async update(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: updateUserSchema }) b: z.infer<typeof updateUserSchema>,
    @CurrentUser() me: AuthUser,
    @Req() req: RequestWithUser,
  ) {
    if (id === me.id && (b.active === false || (b.role && b.role !== 'admin'))) {
      throw new BadRequestException('You cannot deactivate yourself or remove your own admin role.');
    }
    const phone = b.phone ? normalizePhone(b.phone) : b.phone;
    if (b.phone && !phone) throw new BadRequestException('phone: not a valid phone number');
    const updated = await this.db
      .updateTable('users')
      .set({
        ...(b.name !== undefined && { name: b.name }),
        ...(phone !== undefined && { phone }),
        ...(b.role !== undefined && { role: b.role }),
        ...(b.active !== undefined && { active: b.active }),
        ...(b.receivesLeads !== undefined && { receives_leads: b.receivesLeads }),
        ...(b.password !== undefined && { password_hash: await hashPassword(b.password), password_set_at: new Date() }),
        updated_at: new Date(),
      })
      .where('id', '=', id)
      .returning(PUBLIC_COLUMNS)
      .executeTakeFirst();
    if (!updated) throw new NotFoundException('User not found.');
    // A new password, role or deactivation signs the person out of every device.
    if (b.password || b.role || b.active === false) await this.auth.revokeAllForUser(id);
    // A deactivated person's open password links stop working too.
    if (b.active === false) await this.db.updateTable('password_resets').set({ used_at: new Date() }).where('user_id', '=', id).where('used_at', 'is', null).execute();
    await this.audit.log({
      actorId: me.id, action: 'user.update', entity: 'user', entityId: id, ...clientInfo(req),
      data: { fields: Object.keys(b).filter((k) => k !== 'password'), passwordChanged: !!b.password },
    });
    return updated;
  }
}

@Module({ imports: [AuthModule], controllers: [UsersController] })
export class UsersModule {}
