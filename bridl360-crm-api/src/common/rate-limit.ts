import {
  type CanActivate,
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Redis } from 'ioredis';
import { REDIS } from './tokens.js';
import type { RequestWithUser } from './request.js';

/** Fixed-window counter in Redis, shared by every API instance. */
@Injectable()
export class RateLimiter {
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  /** Counts one hit; returns how many seconds to wait if the limit is exceeded, else 0. */
  async hit(key: string, limit: number, windowSec: number): Promise<number> {
    const k = `rl:${key}`;
    const [[, count], [, ttl]] = (await this.redis
      .multi()
      .incr(k)
      .expire(k, windowSec, 'NX')
      .ttl(k)
      .exec()) as [[null, number], [null, number], [null, number]];
    if (count > limit) return ttl > 0 ? ttl : windowSec;
    return 0;
  }

  /** Returns seconds left if the key is already over the limit, without counting a hit. */
  async peek(key: string, limit: number): Promise<number> {
    const k = `rl:${key}`;
    const [[, count], [, ttl]] = (await this.redis.multi().get(k).ttl(k).exec()) as [[null, string | null], [null, number]];
    return Number(count ?? 0) >= limit && ttl > 0 ? ttl : 0;
  }

  async reset(key: string) {
    await this.redis.del(`rl:${key}`);
  }
}

export interface RateLimitOptions {
  limit: number;
  windowSec: number;
  /** ip: per client address; user: per signed-in user (falls back to ip). */
  by?: 'ip' | 'user';
}

export const RateLimit = Reflector.createDecorator<RateLimitOptions>();

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const opts =
      this.reflector.getAllAndOverride(RateLimit, [ctx.getHandler(), ctx.getClass()]) ??
      // Default for every authenticated route: generous, but stops scripted scraping.
      ({ limit: 600, windowSec: 60, by: 'user' } satisfies RateLimitOptions);
    const req = ctx.switchToHttp().getRequest<RequestWithUser>();
    const who = opts.by === 'user' && req.user ? `u:${req.user.id}` : `ip:${req.ip}`;
    const route = `${ctx.getClass().name}.${ctx.getHandler().name}`;
    const wait = await this.limiter.hit(`${route}:${who}`, opts.limit, opts.windowSec);
    if (wait > 0) {
      throw new HttpException(
        { statusCode: 429, message: `Too many requests. Try again in ${wait} seconds.` },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
