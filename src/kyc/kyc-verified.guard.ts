import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';

import { User } from 'src/auth/entities/user.entity';
import { KYC_MESSAGES } from './kyc.constants';
import { KycService } from './kyc.service';

// Money leaves the app only for users whose NIN is verified
@Injectable()
export class KycVerifiedGuard implements CanActivate {
  constructor(private readonly kycService: KycService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    const { user } = (request.res?.locals ?? {}) as { user?: User };

    if (!user?.id || !(await this.kycService.isVerified(user.id))) {
      throw new ForbiddenException(KYC_MESSAGES.withdrawals);
    }

    return true;
  }
}
