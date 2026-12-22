import { Controller, Get, Query, UseFilters, UseGuards } from '@nestjs/common';
import { AdminValidationFilter } from '../admin-validation.filter';
import {
  CurrentStaff,
  StaffAuthGuard,
  StaffRoles,
} from '../auth/staff-auth.guard';
import { Staff, StaffRole } from '../entities/staff.entity';
import { AdminSearchService, SearchDto } from './admin-search.service';

// GET /admin/search?q=: up to 5 users, stores, orders, transactions and
// listings matching an email, phone, name, store name, order number,
// transaction reference or ID (contract operation search)
@Controller('admin/search')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
export class AdminSearchController {
  constructor(private readonly searchService: AdminSearchService) {}

  @Get()
  async search(@Query() { q }: SearchDto, @CurrentStaff() staff: Staff) {
    return {
      status: 'success',
      message: 'OK',
      data: await this.searchService.search(q, staff.role),
    };
  }
}
