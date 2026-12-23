import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { AdminValidationFilter } from '../admin-validation.filter';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import { AdminKycService, ListKycChecksDto } from './admin-kyc.service';

// GET /admin/kyc: NIN checks, oldest first (listKycChecks)
// GET /admin/kyc/{userId}: one user's NIN check (getKycCheck)
@Controller('admin/kyc')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR)
export class AdminKycController {
  constructor(private readonly kycService: AdminKycService) {}

  @Get()
  list(@Query() query: ListKycChecksDto) {
    return this.kycService.list(query);
  }

  @Get(':userId')
  get(@Param('userId', ParseUUIDPipe) userId: string) {
    return this.kycService.get(userId);
  }
}
