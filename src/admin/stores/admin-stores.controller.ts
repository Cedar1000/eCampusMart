import { Controller, Get, Query, UseFilters, UseGuards } from '@nestjs/common';
import { AdminValidationFilter } from '../admin-validation.filter';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import { AdminStoresService, ListStoresDto } from './admin-stores.service';

// GET /admin/stores: product and service stores in one list (listStores)
@Controller('admin/stores')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
export class AdminStoresController {
  constructor(private readonly storesService: AdminStoresService) {}

  @Get()
  list(@Query() query: ListStoresDto) {
    return this.storesService.list(query);
  }
}
