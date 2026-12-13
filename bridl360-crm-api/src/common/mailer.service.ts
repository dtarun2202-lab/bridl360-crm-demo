import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV, type Env } from '../config/env.js';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * Sends account emails (password links, invitations).
 * - MAIL_PROVIDER=log writes them to the API log, for development before email is set up.
 * - MAIL_PROVIDER=resend sends them through resend.com.
 */
@Injectable()
export class MailerService {
  private readonly log = new Logger('Mail');
  /** Emails "sent" in this process, kept only in tests so they can follow the links. */
  readonly outbox: Mail[] = [];

  constructor(@Inject(ENV) private readonly env: Env) {}

  /** True when emails actually reach people; false when they only go to the log. */
  get delivers() {
    return this.env.MAIL_PROVIDER !== 'log';
  }

  async send(mail: Mail): Promise<void> {
    if (this.env.NODE_ENV === 'test') {
      this.outbox.push(mail);
      return;
    }
    if (this.env.MAIL_PROVIDER === 'log') {
      this.log.log(`To: ${mail.to}\nSubject: ${mail.subject}\n\n${mail.text}`);
      return;
    }
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${this.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: this.env.MAIL_FROM, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Email provider answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
}
