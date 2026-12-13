import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Inject, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { NodeResponse } from '@nestjs/platform-node';
import { z } from 'zod';
import { ENV, type Env } from '../config/env.js';
import { KYSELY, type DB } from '../db/db.js';
import { RateLimit } from '../common/rate-limit.js';
import { clientInfo, type AuthUser, type RequestWithUser } from '../common/request.js';
import { AuthService, type Session } from './auth.service.js';
import { CurrentUser, Public } from './decorators.js';
import { passwordProblem, verifyPassword } from './password.js';
import { SignupService } from './signup.service.js';
import { normalizePhone } from '../common/phone.js';

const COOKIE = 'b360_rt';
const COOKIE_PATH = '/v1/auth';

export const loginSchema = z.strictObject({
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  password: z.string().min(1).max(200),
});

const newPassword = z.string().superRefine((pw, ctx) => {
  const problem = passwordProblem(pw);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid link.');

const forgotSchema = z.strictObject({ email: z.email().max(254).transform((e) => e.toLowerCase()) });
const linkSchema = z.strictObject({ token });
const resetSchema = z.strictObject({ token, password: newPassword });
const signupSchema = z.strictObject({
  name: z.string().trim().min(1, 'Enter your name.').max(120),
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  phone: z.string().max(30).transform((p, ctx) => {
    const n = normalizePhone(p);
    if (!n) ctx.addIssue({ code: 'custom', message: 'Enter a valid mobile number.' });
    return n ?? '';
  }),
  password: newPassword,
});
const signupVerifySchema = z.strictObject({
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  code: z.string().trim().regex(/^\d{6}$/, 'The code has 6 digits.'),
});
const changeSchema = z.strictObject({ currentPassword: z.string().min(1).max(200), newPassword });

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
    @Inject(KYSELY) private readonly db: DB,
    @Inject(SignupService) private readonly signup: SignupService,
  ) {}

  @Public()
  @RateLimit({ limit: 20, windowSec: 60, by: 'ip' })
  @Post('login')
  @HttpCode(200)
  async login(
    @Body({ schema: loginSchema }) body: z.infer<typeof loginSchema>,
    @Req() req: RequestWithUser,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    try {
      return this.respond(res, await this.auth.login(body.email, body.password, clientInfo(req)));
    } catch (err) {
      // Someone who asked to join and is still waiting for an admin's code gets told so.
      if (err instanceof UnauthorizedException && (await this.signup.isWaiting(body.email, (h) => verifyPassword(h, body.password)))) {
        throw new ForbiddenException({ statusCode: 403, code: 'signup_pending', message: 'Your request to join is waiting. Ask an admin for your 6-digit code.' });
      }
      throw err;
    }
  }

  /** A salesperson asks to join. Admins get a code to pass on to them. */
  @Public()
  @RateLimit({ limit: 5, windowSec: 900, by: 'ip' })
  @Post('signup')
  @HttpCode(202)
  async requestSignup(@Body({ schema: signupSchema }) body: z.infer<typeof signupSchema>, @Req() req: RequestWithUser) {
    return this.signup.request(body, clientInfo(req));
  }

  /** The code an admin passed on: creates the Sales account and signs in. */
  @Public()
  @RateLimit({ limit: 20, windowSec: 900, by: 'ip' })
  @Post('signup/verify')
  @HttpCode(200)
  async verifySignup(
    @Body({ schema: signupVerifySchema }) body: z.infer<typeof signupVerifySchema>,
    @Req() req: RequestWithUser,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return this.respond(res, await this.signup.verify(body.email, body.code, clientInfo(req)));
  }

  @Public()
  @RateLimit({ limit: 60, windowSec: 60, by: 'ip' })
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: RequestWithUser, @Res({ passthrough: true }) res: NodeResponse) {
    return this.respond(res, await this.auth.refresh(req.cookies?.[COOKIE], clientInfo(req)));
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: RequestWithUser, @Res({ passthrough: true }) res: NodeResponse) {
    await this.auth.logout(req.cookies?.[COOKIE], clientInfo(req));
    res.clearCookie(COOKIE, { path: COOKIE_PATH });
  }

  /** Always answers the same way, whether or not the email has an account. */
  @Public()
  @RateLimit({ limit: 5, windowSec: 900, by: 'ip' })
  @Post('forgot')
  @HttpCode(202)
  async forgot(@Body({ schema: forgotSchema }) body: z.infer<typeof forgotSchema>, @Req() req: RequestWithUser) {
    await this.auth.requestReset(body.email, clientInfo(req));
    return { message: 'If that email has an account, a link to reset the password is on its way.' };
  }

  /** Lets the reset page check a link before asking for a new password. */
  @Public()
  @RateLimit({ limit: 30, windowSec: 900, by: 'ip' })
  @Post('reset/check')
  @HttpCode(200)
  async checkLink(@Body({ schema: linkSchema }) body: z.infer<typeof linkSchema>) {
    const link = await this.auth.checkLink(body.token);
    if (!link) throw new BadRequestException('This link has expired or was already used. Ask for a new one.');
    return link;
  }

  /** Sets the password from a one-time link and signs the person in. */
  @Public()
  @RateLimit({ limit: 10, windowSec: 900, by: 'ip' })
  @Post('reset')
  @HttpCode(200)
  async reset(
    @Body({ schema: resetSchema }) body: z.infer<typeof resetSchema>,
    @Req() req: RequestWithUser,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return this.respond(res, await this.auth.resetPassword(body.token, body.password, clientInfo(req)));
  }

  /** Changes your own password. Other devices are signed out; this one stays signed in. */
  @RateLimit({ limit: 10, windowSec: 900, by: 'user' })
  @Post('password')
  @HttpCode(200)
  async changePassword(
    @Body({ schema: changeSchema }) body: z.infer<typeof changeSchema>,
    @CurrentUser() user: AuthUser,
    @Req() req: RequestWithUser,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return this.respond(res, await this.auth.changePassword(user.id, body.currentPassword, body.newPassword, clientInfo(req)));
  }

  @Get('me')
  async me(@CurrentUser() user: AuthUser) {
    return this.db
      .selectFrom('users')
      .select(['id', 'name', 'email', 'phone', 'role', 'last_login_at', 'password_set_at'])
      .where('id', '=', user.id)
      .executeTakeFirstOrThrow();
  }

  /** The refresh token only ever travels in an httpOnly cookie, out of reach of page scripts. */
  private respond(res: NodeResponse, s: Session) {
    res.cookie(COOKIE, s.refreshToken, {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: COOKIE_PATH,
      expires: s.refreshExpiresAt,
    });
    return { accessToken: s.accessToken, expiresIn: s.expiresIn, user: s.user };
  }
}
