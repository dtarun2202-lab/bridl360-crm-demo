import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { UserRole } from '../db/schema.js';
import type { AuthUser, RequestWithUser } from '../common/request.js';

export const IS_PUBLIC = 'auth:public';
export const ROLES = 'auth:roles';

/** Route needs no sign-in (it authenticates some other way, or is public by design). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Route is limited to these roles. Without it, any signed-in user may call it. */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthUser => ctx.switchToHttp().getRequest<RequestWithUser>().user!,
);
