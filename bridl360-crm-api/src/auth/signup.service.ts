import { randomInt, timingSafeEqual } from 'node:crypto';
import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import { AuditService } from '../common/audit.service.js';
import { MailerService } from '../common/mailer.service.js';
import { ENV, type Env } from '../config/env.js';
import { KYSELY, type DB } from '../db/db.js';
import { notify } from '../notifications/notify.js';
import { AuthService, type Session } from './auth.service.js';
import { hashPassword } from './password.js';

interface Client {
  ip: string | null;
  userAgent: string | null;
}

export const SIGNUP_TTL_HOURS = 24;
export const SIGNUP_MAX_TRIES = 5;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Salespeople ask to join from the sign-in page. Every admin gets a 6-digit code;
 * the salesperson gets in by entering the code an admin passes on to them.
 */
@Injectable()
export class SignupService {
  private readonly log = new Logger('Signup');

  constructor(
    @Inject(KYSELY) private readonly db: DB,
    @Inject(ENV) private readonly env: Env,
    @Inject(MailerService) private readonly mailer: MailerService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  async request(b: { name: string; email: string; phone: string; password: string }, client: Client) {
    const taken = await this.db.selectFrom('users').select('id').where('email', '=', b.email).executeTakeFirst();
    if (taken) throw new ConflictException('This email already has an account. Sign in, or use “Forgot password?”.');
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + SIGNUP_TTL_HOURS * 3_600_000);
    const row = { name: b.name, email: b.email, phone: b.phone, password_hash: await hashPassword(b.password), code, attempts: 0, expires_at: expiresAt };
    // Asking again replaces the earlier request, with a new code.
    const req = await this.db
      .insertInto('signup_requests')
      .values(row)
      .onConflict((oc) => oc.column('email').doUpdateSet({ ...row, created_at: new Date() }))
      .returning(['id'])
      .executeTakeFirstOrThrow();

    const admins = await this.db.selectFrom('users').select(['id', 'name', 'email']).where('role', '=', 'admin').where('active', '=', true).execute();
    await notify(this.db, admins.map((a) => ({
      userId: a.id, kind: 'signup_request' as const,
      title: `${b.name} wants to join as Sales: code ${code}`,
      body: `${b.email} · ${b.phone}. Pass the code on only if you know them. It works for ${SIGNUP_TTL_HOURS} hours.`,
      dedupeKey: `signup:${req.id}:${code}`,
    })));
    const when = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(expiresAt);
    for (const a of admins) {
      try {
        await this.mailer.send({
          to: a.email,
          subject: `${b.name} wants to join Bridl360 CRM: code ${code}`,
          text: `${b.name} asked to join the Bridl360 CRM as a salesperson.\n\nEmail: ${b.email}\nMobile: ${b.phone}\n\nTheir code: ${code}\n\nIf you know this person, give them the code; they type it in to finish joining. It works until ${when} (India time).\nIf you don't know them, ignore this email, or reject the request on the Sales Team page.\n\nSee all requests: ${this.env.APP_URL}/#team`,
          html: `<p>${esc(b.name)} asked to join the Bridl360 CRM as a salesperson.</p><p>Email: ${esc(b.email)}<br>Mobile: ${esc(b.phone)}</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>If you know this person, give them the code; they type it in to finish joining. It works until ${esc(when)} (India time).<br>If you don't know them, ignore this email, or reject the request on the <a href="${esc(this.env.APP_URL)}/#team">Sales Team page</a>.</p>`,
        });
      } catch (err) {
        // The code is also in the admin's bell and on the Sales Team page, so one failed email doesn't block anyone.
        this.log.warn(`could not email ${a.email}: ${(err as Error).message}`);
      }
    }
    await this.audit.log({ action: 'auth.signup_requested', entity: 'signup_request', entityId: req.id, ...client, data: { email: b.email } });
    return { email: b.email, expiresAt };
  }

  /** The right code turns the request into a Sales account and signs the person in. */
  async verify(email: string, code: string, client: Client): Promise<Session> {
    const gone = 'No request is waiting for this email, or it expired. Request access again.';
    const user = await this.db.transaction().execute(async (tx) => {
      const r = await tx.selectFrom('signup_requests').selectAll().where('email', '=', email).where('expires_at', '>', new Date()).forUpdate().executeTakeFirst();
      if (!r) throw new BadRequestException(gone);
      if (!timingSafeEqual(Buffer.from(r.code), Buffer.from(code.padEnd(6, ' ').slice(0, 6)))) {
        const left = SIGNUP_MAX_TRIES - (r.attempts + 1);
        if (left <= 0) {
          await tx.deleteFrom('signup_requests').where('id', '=', r.id).execute();
          return { error: 'Too many wrong codes. Request access again to get a new code.' };
        }
        await tx.updateTable('signup_requests').set({ attempts: sql`attempts + 1` }).where('id', '=', r.id).execute();
        return { error: `That code isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left.` };
      }
      await tx.deleteFrom('signup_requests').where('id', '=', r.id).execute();
      const u = await tx
        .insertInto('users')
        .values({ name: r.name, email: r.email, phone: r.phone, password_hash: r.password_hash, role: 'sales', receives_leads: true, password_set_at: new Date(), last_login_at: new Date() })
        .onConflict((oc) => oc.column('email').doNothing())
        .returning(['id', 'name', 'email', 'role'])
        .executeTakeFirst();
      if (!u) throw new ConflictException('This email already has an account. Sign in, or use “Forgot password?”.');
      await tx.updateTable('notifications').set({ read_at: new Date() }).where('kind', '=', 'signup_request').where('dedupe_key', 'like', `signup:${r.id}:%`).where('read_at', 'is', null).execute();
      return { user: u, requestId: r.id };
    });
    if ('error' in user) throw new BadRequestException(user.error);
    await this.audit.log({ actorId: user.user.id, action: 'auth.signup_approved', entity: 'user', entityId: user.user.id, ...client, data: { request: user.requestId } });
    return this.auth.startSession(user.user, client);
  }

  /** True when this email and password match a request still waiting for its code. */
  async isWaiting(email: string, verifyPw: (hash: string) => Promise<boolean>) {
    const r = await this.db.selectFrom('signup_requests').select('password_hash').where('email', '=', email).where('expires_at', '>', new Date()).executeTakeFirst();
    return !!r && (await verifyPw(r.password_hash));
  }
}
