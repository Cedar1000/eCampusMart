import {
  Body,
  Controller,
  Delete,
  Headers,
  HttpCode,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

import { CurrentUser } from 'src/auth/decorators/get-current-user.decorator';
import { User } from 'src/auth/entities/user.entity';
import { VerifyNinDto } from './dto/verify-nin.dto';
import { KycService } from './kyc.service';
import type { DiditWebhookPayload } from './kyc.service';

@Controller('kyc')
export class KycController {
  constructor(private readonly kycService: KycService) {}

  @Post('nin')
  @HttpCode(200)
  verifyNin(@Body() dto: VerifyNinDto, @CurrentUser() user: User) {
    return this.kycService.verifyNin(user.id, dto);
  }

  // Sandbox only; 404 with the live key
  @Delete('nin')
  reset(@CurrentUser() user: User) {
    return this.kycService.reset(user.id);
  }

  // Didit, when a person settles a check that was in review. Not signed in:
  // the signature is checked instead
  @Post('webhook')
  @HttpCode(200)
  async webhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Body() payload: DiditWebhookPayload,
  ) {
    console.log('KYC webhook received', payload, headers);
    this.kycService.verifyWebhook(req.rawBody, headers);
    await this.kycService.settleFromWebhook(payload);
    return { received: true };
  }
}
