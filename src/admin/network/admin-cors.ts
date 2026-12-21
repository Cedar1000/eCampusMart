import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface';
import type { Request } from 'express';
import { isAdminPath, originAllowed, parseAdminOrigins } from './admin-network';

type CorsCallback = (error: Error | null, options: CorsOptions) => void;

// CORS for the admin web app only. Every other route keeps sending no CORS
// headers, as before: the mobile app does not need them.
// - Origins: ADMIN_CORS_ORIGINS, comma-separated, "*." for one subdomain label.
//   Defaults to the production web app.
// - No credentials: the web app sends the staff bearer token, not cookies.
export const adminCors = (originList = process.env.ADMIN_CORS_ORIGINS) => {
  const patterns = parseAdminOrigins(originList || undefined);

  const allowed: CorsOptions = {
    origin: (origin, callback) =>
      callback(null, originAllowed(origin, patterns)),
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    credentials: false,
    maxAge: 600,
  };
  const none: CorsOptions = { origin: false };

  return {
    patterns,
    delegate: (request: Request, callback: CorsCallback) =>
      callback(
        null,
        isAdminPath(request.originalUrl ?? request.url) ? allowed : none,
      ),
  };
};
