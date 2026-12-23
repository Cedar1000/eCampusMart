import {
  Req,
  Body,
  Post,
  HttpCode,
  UseGuards,
  HttpStatus,
  Controller,
  UseFilters,
} from '@nestjs/common';

import type { Request } from 'express';
import { AdminValidationFilter } from '../admin-validation.filter';
import { StaffRole } from '../entities/staff.entity';
import { AdminAuthService } from './admin-auth.service';

import {
  ChallengeDto,
  AdminSignInDto,
  SetPasswordDto,
  VerifyTwoFactorDto,
} from './dto/admin-auth.dto';

import {
  StaffRoles,
  StaffPublic,
  StaffAuthGuard,
  CurrentStaffSession,
} from './staff-auth.guard';

// Staff sign-in: password, then an authenticator code. See the Auth section of
// the admin contract (eCampusMartAdmin/contract/openapi.yaml)
@Controller('admin/auth')
@UseGuards(StaffAuthGuard)
// 400s carry code VALIDATION_FAILED, like the rest of /admin/*
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
export class AdminAuthController {
  constructor(private readonly adminAuthService: AdminAuthService) {}

  @Post('sign-in')
  @StaffPublic()
  @HttpCode(HttpStatus.OK)
  async signIn(@Body() { email, password }: AdminSignInDto) {
    return {
      status: 'success',
      message: 'Enter the code from your authenticator app',
      data: await this.adminAuthService.signIn(email, password),
    };
  }

  // Not in the contract yet: the page the invite email links to calls it
  @Post('set-password')
  @StaffPublic()
  @HttpCode(HttpStatus.OK)
  async setPassword(@Body() { token, password }: SetPasswordDto) {
    await this.adminAuthService.setPassword(token, password);

    return {
      status: 'success',
      message: 'Password set. Sign in to set up two-factor',
    };
  }

  @Post('2fa/enrol')
  @StaffPublic()
  @HttpCode(HttpStatus.OK)
  async enrol(@Body() { challengeToken }: ChallengeDto) {
    return {
      status: 'success',
      message: 'Scan the QR code, then enter a code from it',
      data: await this.adminAuthService.enrol(challengeToken),
    };
  }

  @Post('2fa/verify')
  @StaffPublic()
  @HttpCode(HttpStatus.OK)
  async verify(
    @Body() { challengeToken, code }: VerifyTwoFactorDto,
    @Req() request: Request,
  ) {
    return {
      status: 'success',
      message: 'Signed in',
      data: await this.adminAuthService.verify(challengeToken, code, {
        ip: request.ip,
        userAgent: request.headers['user-agent'],
      }),
    };
  }

  @Post('sign-out')
  @HttpCode(HttpStatus.OK)
  async signOut(@CurrentStaffSession() sessionId: string) {
    await this.adminAuthService.signOut(sessionId);

    return { status: 'success', message: 'Signed out' };
  }
}
