import { HttpStatus, Injectable, Logger, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { AdminError } from '../admin-errors';
import { IpAllowlist, normaliseIp, parseIpAllowlist } from './admin-network';

// The IP allowlist on /admin/* (admin issue #2). It is configuration: set
// ADMIN_IP_ALLOWLIST to addresses or CIDR ranges and restart, no release
// needed. While it is empty the check is off, and Cloudflare Access with the
// app's password and two-factor sign-in are what keep the back office closed.
@Injectable()
export class IpAllowlistMiddleware implements NestMiddleware {
  private readonly logger = new Logger('AdminIpAllowlist');
  private readonly allowlist: IpAllowlist | null;

  constructor() {
    this.allowlist = parseIpAllowlist(process.env.ADMIN_IP_ALLOWLIST);
    if (this.allowlist) {
      this.logger.log(
        `On: /admin/* is limited to ${this.allowlist.size} address entr${this.allowlist.size === 1 ? 'y' : 'ies'}`,
      );
    } else {
      this.logger.warn(
        'Off: ADMIN_IP_ALLOWLIST is empty, so /admin/* accepts any IP address',
      );
    }
  }

  use(request: Request, _response: Response, next: NextFunction) {
    // CORS preflights carry no token and are answered before this runs; let
    // any that get here through, so the browser sees the real error after
    if (!this.allowlist || request.method === 'OPTIONS') return next();

    if (this.allowlist.allows(request.ip)) return next();

    this.logger.warn(
      `Refused ${request.method} ${request.originalUrl.split('?')[0]} from ${normaliseIp(request.ip) ?? request.ip ?? 'unknown'}`,
    );
    throw new AdminError(
      HttpStatus.FORBIDDEN,
      'IP_NOT_ALLOWED',
      'The admin back office cannot be reached from this network',
    );
  }
}
