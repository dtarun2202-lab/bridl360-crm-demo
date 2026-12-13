import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(20),
  REDIS_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL_SEC: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  CORS_ORIGINS: z.string().default(''),
  TRUST_PROXY: z.string().optional(),
  WEBSITE_FORM_KEY: z.string().min(16),
  META_APP_SECRET: z.string().optional(),
  META_VERIFY_TOKEN: z.string().optional(),
  META_PAGE_TOKEN: z.string().optional(),
  META_GRAPH_VERSION: z.string().default('v21.0'),
  /** Where people open the CRM; used to build password links in emails. */
  APP_URL: z.url().default('http://localhost:5180'),
  /** log: print emails to the API log (development). resend: send through resend.com. */
  MAIL_PROVIDER: z.enum(['log', 'resend']).default('log'),
  MAIL_FROM: z.string().default('Bridl360 CRM <no-reply@bridl360.local>'),
  RESEND_API_KEY: z.string().optional(),
  /** Folder for uploaded call recordings (relative to where the API runs). Back it up with the database. */
  RECORDINGS_DIR: z.string().min(1).default('storage/recordings'),
  RECORDING_MAX_MB: z.coerce.number().int().min(1).max(200).default(30),
  /** Speech-to-text for call recordings. none: recordings are kept without transcripts. */
  TRANSCRIBE_PROVIDER: z.enum(['none', 'openai']).default('none'),
  OPENAI_API_KEY: z.string().optional(),
  TRANSCRIBE_MODEL: z.string().default('whisper-1'),
  /** ISO 639-1 code such as te, hi or en. Leave empty to let the service detect it per call. */
  TRANSCRIBE_LANGUAGE: z.string().regex(/^[a-z]{2}$/).optional().or(z.literal('').transform(() => undefined)),
});

export type Env = z.infer<typeof schema>;
export const ENV = Symbol('ENV');

/** Reads .env (if present) and validates the environment. Fails fast on bad config. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (source === process.env && process.env.NODE_ENV !== 'test') {
    try {
      process.loadEnvFile();
    } catch {
      /* no .env file: rely on the real environment */
    }
  }
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${problems}`);
  }
  if (parsed.data.MAIL_PROVIDER === 'resend' && !parsed.data.RESEND_API_KEY) {
    throw new Error('Invalid environment: RESEND_API_KEY is required when MAIL_PROVIDER=resend');
  }
  if (parsed.data.TRANSCRIBE_PROVIDER === 'openai' && !parsed.data.OPENAI_API_KEY) {
    throw new Error('Invalid environment: OPENAI_API_KEY is required when TRANSCRIBE_PROVIDER=openai');
  }
  if (parsed.data.NODE_ENV === 'production' && parsed.data.MAIL_PROVIDER === 'log') {
    console.warn('MAIL_PROVIDER=log: password emails are only written to the log. Set MAIL_PROVIDER=resend.');
  }
  if (parsed.data.NODE_ENV === 'production' && !parsed.data.META_APP_SECRET) {
    // Not fatal: Meta webhooks are simply rejected until it is set.
    console.warn('META_APP_SECRET is not set: WhatsApp/Instagram webhooks will be rejected.');
  }
  return parsed.data;
}
