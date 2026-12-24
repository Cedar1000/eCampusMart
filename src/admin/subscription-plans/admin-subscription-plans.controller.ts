import { Controller, Get, UseFilters, UseGuards } from '@nestjs/common';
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
  constructor(private readonly plans: AdminSubscriptionPlansService) {}

  @Get()
  list() {
    return this.plans.list();
  }
}
