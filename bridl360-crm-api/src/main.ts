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
  const trustProxy = env.TRUST_PROXY ? env.TRUST_PROXY.split(',').map((s) => s.trim()) : undefined;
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

async function bootstrap() {
  const env = loadEnv();
  const app = await createApp();
  const server = app.getHttpServer();
  server.keepAliveTimeout = 72_000; // longer than a typical load-balancer idle timeout
  await app.listen(env.PORT, '0.0.0.0');
  console.log(`Bridl360 CRM API listening on :${env.PORT}`);
}

if (process.argv[1]?.endsWith('/main.js')) await bootstrap();
