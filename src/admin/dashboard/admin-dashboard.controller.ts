import { Controller, Get, Query, UseFilters, UseGuards } from '@nestjs/common';
import { AdminValidationFilter } from '../admin-validation.filter';
import {
  CurrentStaff,
  StaffAuthGuard,
  StaffRoles,
} from '../auth/staff-auth.guard';
import { Staff, StaffRole } from '../entities/staff.entity';
import {
  AdminDashboardService,
  DashboardQueryDto,
} from './admin-dashboard.service';

// GET /admin/dashboard (getDashboard): numbers a role can't act on are null
@Controller('admin/dashboard')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
export class AdminDashboardController {
  constructor(private readonly dashboardService: AdminDashboardService) {}

  @Get()
  get(@CurrentStaff() staff: Staff, @Query() query: DashboardQueryDto) {
    return this.dashboardService.get(staff, query);
  }
}
