import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';
import { KYSELY, type DB } from '../db/db.js';
import type { ResetPurpose } from '../db/schema.js';
import { MailerService } from '../common/mailer.service.js';
import { hashToken } from './tokens.service.js';

const TTL_MS: Record<ResetPurpose, number> = {
  reset: 60 * 60_000, // 1 hour
  invite: 7 * 86_400_000, // 7 days
};

export interface IssuedLink {
  url: string;
  expiresAt: Date;
  /** True when the link was emailed; false when email isn't set up and only the log has it. */
  emailed: boolean;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * One-time links to choose a password: "forgot password", admin-sent resets and invitations.
 * Only a hash of each token is stored. A new link cancels the person's older ones.
 * The token goes in the URL fragment (#), so browsers never send it to a server or in a Referer.
 */
@Injectable()
export class PasswordLinksService {
  private readonly log = new Logger('PasswordLinks');

  constructor(
    @Inject(KYSELY) private readonly db: DB,
    @Inject(ENV) private readonly env: Env,
    @Inject(MailerService) private readonly mailer: MailerService,
  ) {}

  async issue(user: { id: string; name: string; email: string }, purpose: ResetPurpose, createdBy: string | null): Promise<IssuedLink> {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + TTL_MS[purpose]);
    await this.db.transaction().execute(async (tx) => {
      await tx.updateTable('password_resets').set({ used_at: new Date() }).where('user_id', '=', user.id).where('used_at', 'is', null).execute();
      await tx
        .insertInto('password_resets')
        .values({ user_id: user.id, token_hash: hashToken(token), purpose, expires_at: expiresAt, created_by: createdBy })
        .execute();
    });
    const url = `${this.env.APP_URL.replace(/\/$/, '')}/#/${purpose === 'invite' ? 'welcome' : 'reset'}?token=${token}`;
    let emailed = false;
    try {
      await this.mailer.send(this.mail(user, purpose, url));
      emailed = this.mailer.delivers;
    } catch (err) {
      // The link still works; the admin can share it another way.
      this.log.error(`Could not email ${purpose} link for user ${user.id}: ${(err as Error).message}`);
    }
    return { url, expiresAt, emailed };
  }

  private mail(user: { name: string; email: string }, purpose: ResetPurpose, url: string) {
    const first = user.name.split(/\s+/)[0] ?? user.name;
    if (purpose === 'invite') {
      return {
        to: user.email,
        subject: 'Your Bridl360 CRM account',
        text: `Hi ${first},\n\nAn account has been created for you on Bridl360 CRM. Choose your password here (the link works once and expires in 7 days):\n\n${url}\n\nYour sign-in email is ${user.email}.`,
        html: `<p>Hi ${esc(first)},</p><p>An account has been created for you on Bridl360 CRM.</p><p><a href="${esc(url)}">Choose your password</a></p><p>The link works once and expires in 7 days. Your sign-in email is ${esc(user.email)}.</p>`,
      };
    }
    return {
      to: user.email,
      subject: 'Reset your Bridl360 CRM password',
      text: `Hi ${first},\n\nUse this link to choose a new password. It works once and expires in 1 hour:\n\n${url}\n\nIf you didn't ask for this, ignore this email; your password stays the same.`,
      html: `<p>Hi ${esc(first)},</p><p><a href="${esc(url)}">Choose a new password</a></p><p>The link works once and expires in 1 hour. If you didn't ask for this, ignore this email; your password stays the same.</p>`,
    };
  }
}
