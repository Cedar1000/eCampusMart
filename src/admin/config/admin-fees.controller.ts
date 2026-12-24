import {
  Body,
  Controller,
  Get,
  Patch,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { AdminValidationFilter } from '../admin-validation.filter';
import { CurrentAuditActor } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import { AdminConfigService, UpdateFeesDto } from './admin-config.service';

// GET /admin/fees (every role) and PATCH /admin/fees (super-admin only),
// admin issue #24
@Controller('admin/fees')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
export class AdminFeesController {
  constructor(private readonly config: AdminConfigService) {}

  @Get()
  get() {
    return this.config.getFees();
  }

  @Patch()
  @StaffRoles()
  update(@Body() dto: UpdateFeesDto, @CurrentAuditActor() actor: AuditActor) {
    return this.config.updateFees(dto, actor);
  }
}
