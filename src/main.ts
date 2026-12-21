import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { adminCors } from './admin/network/admin-cors';
import { parseTrustProxy } from './admin/network/admin-network';

const SHUTDOWN_TIMEOUT_MS = 5000;

// Graceful shutdown can hang when Redis is unreachable (BullMQ waits to reconnect).
// Then the process never exits: watch mode stalls and the old copy keeps running.
const forceExitIfShutdownHangs = () => {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      setTimeout(() => {
        console.error(
          `Shutdown took over ${SHUTDOWN_TIMEOUT_MS}ms after ${signal}, forcing exit`,
        );
        process.exit(1);
      }, SHUTDOWN_TIMEOUT_MS).unref();
    });
  }
};

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });

  // The client's real address for request.ip, used by the admin IP allowlist
  app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

  // Only /admin/* gets CORS headers, for the admin web app's origins
  app.enableCors(adminCors().delegate);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.enableShutdownHooks();
  forceExitIfShutdownHangs();

  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
