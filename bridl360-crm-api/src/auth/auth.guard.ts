import { type CanActivate, type ExecutionContext, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { UserRole } from '../db/schema.js';
import type { RequestWithUser } from '../common/request.js';
import { IS_PUBLIC, ROLES } from './decorators.js';
import { TokensService } from './tokens.service.js';

/**
 * Global guard: every route needs a valid access token unless marked @Public(),
 * and routes marked @Roles(...) also need one of those roles.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TokensService) private readonly tokens: TokensService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<RequestWithUser>();
    const header = req.headers.authorization;
    const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : null;
    const user = token ? await this.tokens.verifyAccess(token) : null;
    if (!user) throw new UnauthorizedException('Sign in required.');
    req.user = user;

    const roles = this.reflector.getAllAndOverride<UserRole[] | undefined>(ROLES, targets);
    if (roles && !roles.includes(user.role)) throw new ForbiddenException('You do not have access to this.');
    return true;
  }
}
