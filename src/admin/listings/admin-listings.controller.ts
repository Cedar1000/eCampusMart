import { Controller, Get, Query, UseFilters, UseGuards } from '@nestjs/common';
import { AdminValidationFilter } from '../admin-validation.filter';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import {
  AdminListingsService,
  ListListingsDto,
} from './admin-listings.service';

// GET /admin/listings: products, services and housing in one list (listListings)
@Controller('admin/listings')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR)
export class AdminListingsController {
  constructor(private readonly listingsService: AdminListingsService) {}

  @Get()
  list(@Query() query: ListListingsDto) {
    return this.listingsService.list(query);
  }
}
