import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

import { User } from 'src/auth/entities/user.entity';
import { KYC_MESSAGES } from './kyc.constants';
import { KycService } from './kyc.service';

// Money leaves the app only for users whose NIN is verified, once
// KYC_WITHDRAWALS_REQUIRE_NIN=true. It's off until NIN checks work on the
// server, so nobody is locked out of withdrawals meanwhile
@Injectable()
export class KycVerifiedGuard implements CanActivate {
  constructor(
    private readonly kycService: KycService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext) {
    if (this.config.get<string>('KYC_WITHDRAWALS_REQUIRE_NIN') !== 'true') {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const { user } = (request.res?.locals ?? {}) as { user?: User };

    if (!user?.id || !(await this.kycService.isVerified(user.id))) {
      throw new ForbiddenException(KYC_MESSAGES.withdrawals);
    }

    return true;
  }
}
