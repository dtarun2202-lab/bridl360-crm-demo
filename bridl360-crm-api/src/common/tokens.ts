/** Injection token for the shared ioredis client. Kept apart from core.module to avoid an import cycle. */
export const REDIS = Symbol('REDIS');
