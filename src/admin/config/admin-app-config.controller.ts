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
import {
  AdminAppConfigService,
  UpdateAppConfigDto,
} from './admin-app-config.service';

// GET /admin/app-config (every role) and PATCH /admin/app-config
// (super-admin only), admin issue #27
@Controller('admin/app-config')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
export class AdminAppConfigController {
  constructor(private readonly config: AdminAppConfigService) {}

  @Get()
  get() {
    return this.config.get();
  }

  @Patch()
  @StaffRoles()
  update(
    @Body() dto: UpdateAppConfigDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.config.update(dto, actor);
  }
}
