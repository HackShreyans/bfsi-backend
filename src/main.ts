import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { loadEnv } from './config/env';
import { setupSwagger } from './swagger';
import { StripSecretsInterceptor } from './common/interceptors/strip-secrets.interceptor';

loadEnv();

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    cors: {
      origin: process.env.CORS_ORIGIN?.split(',').filter(Boolean) || ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://localhost:3002', 'http://127.0.0.1:3002'],
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    },
  });
  app.setGlobalPrefix('api');
  // CSV bulk upload of existing loans (up to 500 rows) needs more than the 100 KB default.
  app.useBodyParser('json', { limit: '2mb' });
  app.use(helmet());
  // Strict limit where it matters: password guessing on login (failed attempts only).
  app.use(
    '/api/auth/login',
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 20,
      skipSuccessfulRequests: true,
      standardHeaders: true,
      legacyHeaders: false,
      message: { statusCode: 429, message: 'Too many failed sign-in attempts. Please wait 15 minutes and try again.' },
    }),
  );
  // General API limit. Field teams often share one public IP (office Wi-Fi or
  // mobile carrier NAT), and one dashboard load makes ~15 requests, so 120/min
  // locked out whole teams.
  app.use(
    rateLimit({
      windowMs: 60 * 1000,
      max: 600,
      standardHeaders: true,
      legacyHeaders: false,
      message: { statusCode: 429, message: 'Too many requests. Please try again in a minute.' },
    }),
  );

  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true } }));
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalInterceptors(new StripSecretsInterceptor());
  setupSwagger(app);

  const port = process.env.PORT ? Number(process.env.PORT) : 4000;
  await app.listen(port);
  console.log(`Backend started on http://localhost:${port}`);
}

bootstrap();
