import { randomUUID } from 'node:crypto';
import { BadRequestException, HttpException, HttpStatus, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { sql } from 'kysely';
import { ENV, type Env } from '../config/env.js';
import { KYSELY, type DB } from '../db/db.js';
import { AuditService } from '../common/audit.service.js';
import { RateLimiter } from '../common/rate-limit.js';
import type { AuthUser } from '../common/request.js';
import { burnPasswordCheck, hashPassword, verifyPassword } from './password.js';
import { PasswordLinksService } from './password-links.service.js';
import { hashToken, TokensService } from './tokens.service.js';

interface Client {
  ip: string | null;
  userAgent: string | null;
}

export interface Session {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshExpiresAt: Date;
  user: AuthUser & { email: string };
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(KYSELY) private readonly db: DB,
    @Inject(ENV) private readonly env: Env,
    @Inject(TokensService) private readonly tokens: TokensService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(PasswordLinksService) private readonly links: PasswordLinksService,
  ) {}

  async login(email: string, password: string, client: Client): Promise<Session> {
    // Lock an account for 15 minutes after 10 failed attempts, from any address.
    const failKey = `login-fail:${email.toLowerCase()}`;
    const locked = await this.limiter.peek(failKey, 10);
    if (locked > 0) {
      throw new HttpException(`Too many failed sign-in attempts. Try again in ${Math.ceil(locked / 60)} minutes.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const user = await this.db.selectFrom('users').selectAll().where('email', '=', email).executeTakeFirst();
    const ok = user ? await verifyPassword(user.password_hash, password) : (await burnPasswordCheck(password), false);
    if (!user || !ok || !user.active) {
      await this.limiter.hit(failKey, 1_000, 900);
      await this.audit.log({ actorId: user?.id, action: 'auth.login_failed', ...client, data: { email, reason: !user ? 'unknown_email' : !ok ? 'bad_password' : 'inactive' } });
      throw new UnauthorizedException('Email or password is incorrect.');
    }
    await this.limiter.reset(failKey);
    await this.db.updateTable('users').set({ last_login_at: new Date() }).where('id', '=', user.id).execute();
    await this.audit.log({ actorId: user.id, action: 'auth.login', ...client });
    return this.issue({ id: user.id, role: user.role, name: user.name }, user.email, randomUUID(), client);
  }

  /** Rotates the refresh token. Reusing an old token revokes the whole login (likely theft). */
  async refresh(token: string | undefined, client: Client): Promise<Session> {
    if (!token) throw new UnauthorizedException('Sign in required.');
    const row = await this.db
      .selectFrom('refresh_tokens as rt')
      .innerJoin('users as u', 'u.id', 'rt.user_id')
      .select(['rt.id', 'rt.family_id', 'rt.expires_at', 'rt.revoked_at', 'u.id as user_id', 'u.role', 'u.name', 'u.email', 'u.active'])
      .where('rt.token_hash', '=', hashToken(token))
      .executeTakeFirst();
    if (!row) throw new UnauthorizedException('Session expired. Sign in again.');
    if (row.revoked_at) {
      await this.revokeFamily(row.family_id);
      await this.audit.log({ actorId: row.user_id, action: 'auth.refresh_reuse_detected', ...client, data: { family: row.family_id } });
      throw new UnauthorizedException('Session expired. Sign in again.');
    }
    if (row.expires_at < new Date() || !row.active) {
      await this.revokeFamily(row.family_id);
      throw new UnauthorizedException('Session expired. Sign in again.');
    }
    // Revoke-then-issue in one statement so two parallel refreshes can't both succeed.
    const revoked = await this.db
      .updateTable('refresh_tokens')
      .set({ revoked_at: new Date() })
      .where('id', '=', row.id)
      .where('revoked_at', 'is', null)
      .returning('id')
      .executeTakeFirst();
    if (!revoked) throw new UnauthorizedException('Session expired. Sign in again.');
    const session = await this.issue({ id: row.user_id, role: row.role, name: row.name }, row.email, row.family_id, client);
    await this.db
      .updateTable('refresh_tokens')
      .set({ replaced_by: sql`(select id from refresh_tokens where token_hash = ${hashToken(session.refreshToken)})` })
      .where('id', '=', row.id)
      .execute();
    return session;
  }

  async logout(token: string | undefined, client: Client) {
    if (!token) return;
    const row = await this.db
      .selectFrom('refresh_tokens')
      .select(['family_id', 'user_id'])
      .where('token_hash', '=', hashToken(token))
      .executeTakeFirst();
    if (!row) return;
    await this.revokeFamily(row.family_id);
    await this.audit.log({ actorId: row.user_id, action: 'auth.logout', ...client });
  }

  /**
   * "Forgot password": emails a one-time link if the address belongs to an active account.
   * The caller always gets the same answer, so it can't be used to find out who has an account.
   */
  async requestReset(email: string, client: Client) {
    // At most 3 emails an hour per address, so nobody can flood someone's inbox.
    if (await this.limiter.hit(`reset-mail:${email}`, 3, 3600)) return;
    const user = await this.db.selectFrom('users').select(['id', 'name', 'email', 'active']).where('email', '=', email).executeTakeFirst();
    if (!user?.active) {
      await this.audit.log({ action: 'auth.reset_requested_unknown', ...client, data: { email } });
      return;
    }
    // Not awaited: sending takes time, and a slower answer would reveal that the account exists.
    void this.links.issue(user, 'reset', null).then(
      () => this.audit.log({ actorId: user.id, action: 'auth.reset_requested', entity: 'user', entityId: user.id, ...client }),
      () => undefined,
    );
  }

  /** Who a password link is for, so the page can greet them. Null if it is used, expired or unknown. */
  async checkLink(token: string) {
    const row = await this.openLink(token);
    return row ? { name: row.name, email: row.email, purpose: row.purpose } : null;
  }

  /** Sets a new password from a one-time link, signs out every other device, and signs this one in. */
  async resetPassword(token: string, password: string, client: Client): Promise<Session> {
    const hash = await hashPassword(password);
    const user = await this.db.transaction().execute(async (tx) => {
      // Claiming the link and using it happen together: a link can't be used twice, even in parallel.
      const link = await tx
        .updateTable('password_resets')
        .set({ used_at: new Date() })
        .where('token_hash', '=', hashToken(token))
        .where('used_at', 'is', null)
        .where('expires_at', '>', new Date())
        .returning(['user_id', 'purpose'])
        .executeTakeFirst();
      if (!link) return null;
      const u = await tx
        .updateTable('users')
        .set({ password_hash: hash, password_set_at: new Date(), updated_at: new Date() })
        .where('id', '=', link.user_id)
        .where('active', '=', true)
        .returning(['id', 'name', 'email', 'role'])
        .executeTakeFirst();
      return u ? { ...u, purpose: link.purpose } : null;
    });
    if (!user) throw new BadRequestException('This link has expired or was already used. Ask for a new one.');
    await this.revokeAllForUser(user.id);
    await this.limiter.reset(`login-fail:${user.email}`);
    await this.db.updateTable('users').set({ last_login_at: new Date() }).where('id', '=', user.id).execute();
    await this.audit.log({ actorId: user.id, action: user.purpose === 'invite' ? 'auth.invite_accepted' : 'auth.password_reset', entity: 'user', entityId: user.id, ...client });
    return this.issue({ id: user.id, role: user.role, name: user.name }, user.email, randomUUID(), client);
  }

  /** Changes a signed-in user's password. Every other device is signed out; this one gets a new session. */
  async changePassword(userId: string, current: string, next: string, client: Client): Promise<Session> {
    const failKey = `pw-change-fail:${userId}`;
    const wait = await this.limiter.peek(failKey, 5);
    if (wait > 0) throw new HttpException(`Too many wrong attempts. Try again in ${Math.ceil(wait / 60)} minutes.`, HttpStatus.TOO_MANY_REQUESTS);
    const user = await this.db.selectFrom('users').select(['id', 'name', 'email', 'role', 'password_hash', 'active']).where('id', '=', userId).executeTakeFirst();
    if (!user?.active) throw new UnauthorizedException('Sign in required.');
    if (!(await verifyPassword(user.password_hash, current))) {
      await this.limiter.hit(failKey, 1_000, 900);
      await this.audit.log({ actorId: userId, action: 'auth.password_change_failed', entity: 'user', entityId: userId, ...client });
      throw new BadRequestException('Your current password is not correct.');
    }
    if (current === next) throw new BadRequestException('The new password must be different from the current one.');
    await this.limiter.reset(failKey);
    await this.db
      .updateTable('users')
      .set({ password_hash: await hashPassword(next), password_set_at: new Date(), updated_at: new Date() })
      .where('id', '=', userId)
      .execute();
    await this.revokeAllForUser(userId);
    await this.db.updateTable('password_resets').set({ used_at: new Date() }).where('user_id', '=', userId).where('used_at', 'is', null).execute();
    await this.audit.log({ actorId: userId, action: 'auth.password_changed', entity: 'user', entityId: userId, ...client });
    return this.issue({ id: user.id, role: user.role, name: user.name }, user.email, randomUUID(), client);
  }

  private openLink(token: string) {
    return this.db
      .selectFrom('password_resets as pr')
      .innerJoin('users as u', 'u.id', 'pr.user_id')
      .select(['u.name', 'u.email', 'pr.purpose'])
      .where('pr.token_hash', '=', hashToken(token))
      .where('pr.used_at', 'is', null)
      .where('pr.expires_at', '>', new Date())
      .where('u.active', '=', true)
      .executeTakeFirst();
  }

  /** Signs the user out everywhere (used when a password or role changes). */
  async revokeAllForUser(userId: string) {
    await this.db
      .updateTable('refresh_tokens')
      .set({ revoked_at: new Date() })
      .where('user_id', '=', userId)
      .where('revoked_at', 'is', null)
      .execute();
  }

  private async revokeFamily(familyId: string) {
    await this.db
      .updateTable('refresh_tokens')
      .set({ revoked_at: new Date() })
      .where('family_id', '=', familyId)
      .where('revoked_at', 'is', null)
      .execute();
  }

  /** Signs in someone who just proved who they are another way (e.g. an admin's sign-up code). */
  startSession(user: { id: string; name: string; email: string; role: AuthUser['role'] }, client: Client): Promise<Session> {
    return this.issue({ id: user.id, role: user.role, name: user.name }, user.email, randomUUID(), client);
  }

  private async issue(user: AuthUser, email: string, familyId: string, client: Client): Promise<Session> {
    const { token, hash } = this.tokens.newRefreshToken();
    const refreshExpiresAt = new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
    await this.db
      .insertInto('refresh_tokens')
      .values({ user_id: user.id, family_id: familyId, token_hash: hash, expires_at: refreshExpiresAt, ip: client.ip, user_agent: client.userAgent })
      .execute();
    return {
      accessToken: await this.tokens.signAccess(user),
      expiresIn: this.env.ACCESS_TOKEN_TTL_SEC,
      refreshToken: token,
      refreshExpiresAt,
      user: { ...user, email },
    };
  }
}
