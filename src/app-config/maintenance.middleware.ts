import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AppConfigService } from './app-config.service';

export const DEFAULT_MAINTENANCE_MESSAGE =
  "eCampusMart is down for maintenance. We'll be back shortly.";

// While maintenance is on, every app call answers 503 with code MAINTENANCE
// (admin issue #27). /app-config, /admin and the payment and identity
// webhooks are left out in AppModule, so the app can show the screen, staff
// can turn it off, and payments still settle
@Injectable()
export class MaintenanceMiddleware implements NestMiddleware {
  constructor(private readonly config: AppConfigService) {}

  async use(_req: Request, res: Response, next: NextFunction) {
    const config = await this.config.current();
    if (!config.maintenanceEnabled) return next();
    res.status(503).json({
      statusCode: 503,
      message: config.maintenanceMessage || DEFAULT_MAINTENANCE_MESSAGE,
      error: 'Service Unavailable',
      code: 'MAINTENANCE',
    });
  }
}
