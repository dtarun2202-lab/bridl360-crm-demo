import { randomUUID } from 'node:crypto';
import { HttpException, HttpStatus, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { sql } from 'kysely';
import { ENV, type Env } from '../config/env.js';
import { KYSELY, type DB } from '../db/db.js';
import { AuditService } from '../common/audit.service.js';
import { RateLimiter } from '../common/rate-limit.js';
import type { AuthUser } from '../common/request.js';
import { burnPasswordCheck, verifyPassword } from './password.js';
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
