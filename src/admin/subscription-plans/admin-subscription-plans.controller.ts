import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { CurrentAuditActor } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import {
  AdminConfigService,
  UpdatePlanDto,
} from '../config/admin-config.service';
import { AdminValidationFilter } from '../admin-validation.filter';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import { AdminSubscriptionPlansService } from './admin-subscription-plans.service';

// GET /admin/subscription-plans (listSubscriptionPlans)
@Controller('admin/subscription-plans')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
export class AdminSubscriptionPlansController {
  constructor(
    private readonly plans: AdminSubscriptionPlansService,
    private readonly config: AdminConfigService,
  ) {}

  @Get()
  list() {
    return this.plans.list();
  }

  // Super-admin only (admin issue #24)
  @Patch(':planId')
  @StaffRoles()
  update(
    @Param('planId', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePlanDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.config.updatePlan(id, dto, actor);
  }
}
