import { Controller, Get, Query, UseFilters, UseGuards } from '@nestjs/common';
import { AdminValidationFilter } from '../admin-validation.filter';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import { AdminOrdersService, ListOrdersDto } from './admin-orders.service';

// GET /admin/orders: every order, not only the caller's (listOrders)
@Controller('admin/orders')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
export class AdminOrdersController {
  constructor(private readonly ordersService: AdminOrdersService) {}

  @Get()
  list(@Query() query: ListOrdersDto) {
    return this.ordersService.list(query);
  }
}
