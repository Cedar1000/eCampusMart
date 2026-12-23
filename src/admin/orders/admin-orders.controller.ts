import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { AdminValidationFilter } from '../admin-validation.filter';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import { AdminOrdersService, ListOrdersDto } from './admin-orders.service';

// GET /admin/orders: every order, not only the caller's (listOrders)
// GET /admin/orders/{orderId}: one order with its timeline (getOrder)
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

  @Get(':orderId')
  get(@Param('orderId', ParseUUIDPipe) id: string) {
    return this.ordersService.get(id);
  }
}
