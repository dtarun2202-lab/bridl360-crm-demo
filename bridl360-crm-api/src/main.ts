import 'reflect-metadata';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { loadEnv } from './config/env.js';

export async function createApp(): Promise<NestNodeApplication> {
  const env = loadEnv();
  // A number trusts that many proxies in front of the API (e.g. 2 for Vercel + Render's load balancer);
  // otherwise a comma-separated list of proxy addresses such as loopback.
  const tp = env.TRUST_PROXY?.trim();
  const hops = tp && /^\d+$/.test(tp) ? Number(tp) : 0;
  const trustProxy = !tp ? undefined : hops ? (_addr: string, hop: number) => hop < hops : tp.split(',').map((s) => s.trim());
  const app = await NestFactory.create<NestNodeApplication>(AppModule, new NodeAdapter(trustProxy ? { trustProxy } : {}), {
    rawBody: true, // needed to check webhook signatures byte-for-byte
    logger: env.NODE_ENV === 'test' ? ['error'] : ['log', 'warn', 'error'],
  });
  app.setGlobalPrefix('v1', { exclude: ['health'] });
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.use(helmet());
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '1mb' });
  app.enableCors({
    origin: env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    maxAge: 600,
  });
  app.enableShutdownHooks();
  return app;
}

export async function bootstrap() {
  const env = loadEnv();
  const app = await createApp();
  const server = app.getHttpServer();
  server.keepAliveTimeout = 72_000; // longer than a typical load-balancer idle timeout
  await app.listen(env.PORT, '0.0.0.0');
  console.log(`Bridl360 CRM API listening on :${env.PORT}`);
}

if (process.argv[1]?.endsWith('/main.js')) await bootstrap();
