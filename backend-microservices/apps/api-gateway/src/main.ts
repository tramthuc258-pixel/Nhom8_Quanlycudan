import 'reflect-metadata';
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { allowedOrigins } from '../../../libs/common/src/cors';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.enableCors({ origin:allowedOrigins(), credentials: true });
  app.enableShutdownHooks();
  await app.listen(Number(process.env.GATEWAY_PORT ?? 7000));
}

void bootstrap();
