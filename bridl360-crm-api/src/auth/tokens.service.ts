import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { jwtVerify, SignJWT } from 'jose';
import { ENV, type Env } from '../config/env.js';
import { USER_ROLES, type UserRole } from '../db/schema.js';
import type { AuthUser } from '../common/request.js';

const ISSUER = 'bridl360-crm';
const AUDIENCE = 'bridl360-crm-api';

@Injectable()
export class TokensService {
  private readonly key: Uint8Array;
  constructor(@Inject(ENV) private readonly env: Env) {
    this.key = new TextEncoder().encode(env.JWT_SECRET);
  }

  /** Short-lived access token. Role changes and deactivation take effect at the next refresh. */
  signAccess(u: AuthUser): Promise<string> {
    return new SignJWT({ role: u.role, name: u.name })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(u.id)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.env.ACCESS_TOKEN_TTL_SEC}s`)
      .sign(this.key);
  }

  async verifyAccess(token: string): Promise<AuthUser | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ['HS256'],
      });
      const role = payload.role as UserRole;
      if (!payload.sub || !USER_ROLES.includes(role)) return null;
      return { id: payload.sub, role, name: String(payload.name ?? '') };
    } catch {
      return null;
    }
  }

  /** Opaque refresh token: only its hash is stored. */
  newRefreshToken(): { token: string; hash: Buffer } {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: hashToken(token) };
  }
}

export const hashToken = (t: string) => createHash('sha256').update(t).digest();
