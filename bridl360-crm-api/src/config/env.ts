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
  if (parsed.data.NODE_ENV === 'production' && !parsed.data.META_APP_SECRET) {
    // Not fatal: Meta webhooks are simply rejected until it is set.
    console.warn('META_APP_SECRET is not set: WhatsApp/Instagram webhooks will be rejected.');
  }
  return parsed.data;
}
