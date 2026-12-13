import { tmpdir } from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Tests run against real Postgres and Redis (docker compose), in a separate database.
export default defineConfig({
  test: {
    globals: true,
    include: ['src/**/*.spec.ts', 'test/**/*.e2e-spec.ts'],
    globalSetup: ['test/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://bridl360:devpassword@127.0.0.1:5432/bridl360_test',
      REDIS_URL: 'redis://:devpassword@127.0.0.1:6379/1',
      JWT_SECRET: 'test-secret-test-secret-test-secret-123456',
      WEBSITE_FORM_KEY: 'test-site-key-0123456789',
      META_APP_SECRET: 'meta-test-secret',
      META_VERIFY_TOKEN: 'meta-verify-token',
      CORS_ORIGINS: 'http://localhost:5180',
      RECORDINGS_DIR: path.join(tmpdir(), 'bridl360-test-recordings'),
      RECORDING_MAX_MB: '1',
    },
  },
});
