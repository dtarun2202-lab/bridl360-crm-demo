import type { NodeRequest } from '@nestjs/platform-node';
import type { UserRole } from '../db/schema.js';

export interface AuthUser {
  id: string;
  role: UserRole;
  name: string;
}

export type RequestWithUser = NodeRequest & {
  user?: AuthUser;
  rawBody?: Buffer;
  cookies?: Record<string, string>;
};

export function clientInfo(req: RequestWithUser) {
  const ua = req.headers['user-agent'];
  return { ip: req.ip ?? null, userAgent: typeof ua === 'string' ? ua.slice(0, 300) : null };
}

/** Admins and managers see and act on every lead; sales see their own. */
export const isManager = (u: Pick<AuthUser, 'role'>) => u.role === 'admin' || u.role === 'manager';
