import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { AdminValidationFilter } from '../admin-validation.filter';
import { CurrentAuditActor } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import {
  AdminStaffService,
  InviteStaffDto,
  ListStaffDto,
  StaffReasonDto,
  UpdateStaffDto,
} from './admin-staff.service';

// Staff accounts (contract tag Staff): listStaff, inviteStaff, updateStaff and
// resetStaffTwoFactor. No roles listed: super-admin only
@Controller('admin/staff')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles()
export class AdminStaffController {
  constructor(private readonly staffService: AdminStaffService) {}

  @Get()
  list(@Query() query: ListStaffDto) {
    return this.staffService.list(query);
  }

  @Post()
  invite(@Body() dto: InviteStaffDto, @CurrentAuditActor() actor: AuditActor) {
    return this.staffService.invite(dto, actor);
  }

  @Patch(':staffId')
  update(
    @Param('staffId', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStaffDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.staffService.update(id, dto, actor);
  }

  @Post(':staffId/reset-2fa')
  @HttpCode(HttpStatus.OK)
  resetTwoFactor(
    @Param('staffId', ParseUUIDPipe) id: string,
    @Body() dto: StaffReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.staffService.resetTwoFactor(id, dto, actor);
  }
}
