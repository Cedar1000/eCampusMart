import { Controller, Get, Query, UseFilters, UseGuards } from '@nestjs/common';
import { AdminValidationFilter } from '../admin-validation.filter';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import {
  AdminCampusesService,
  ListCampusesDto,
} from './admin-campuses.service';

// GET /admin/campuses (listCampuses). Every role reads campuses, for filters
@Controller('admin/campuses')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
export class AdminCampusesController {
  constructor(private readonly campusesService: AdminCampusesService) {}

  @Get()
  list(@Query() query: ListCampusesDto) {
    return this.campusesService.list(query);
  }
}
