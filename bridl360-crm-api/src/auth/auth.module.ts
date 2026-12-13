import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { RateLimitGuard } from '../common/rate-limit.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { PasswordLinksService } from './password-links.service.js';
import { SignupService } from './signup.service.js';
import { TokensService } from './tokens.service.js';

@Module({
  controllers: [AuthController],
  providers: [
    TokensService,
    AuthService,
    PasswordLinksService,
    SignupService,
    // Order matters: identify the caller first, then rate-limit per user.
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
  ],
  exports: [AuthService, TokensService, PasswordLinksService],
})
export class AuthModule {}
