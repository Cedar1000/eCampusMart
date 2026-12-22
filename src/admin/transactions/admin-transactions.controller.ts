import { Controller, Get, Query, UseFilters, UseGuards } from '@nestjs/common';
import { AdminValidationFilter } from '../admin-validation.filter';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import {
  AdminTransactionsService,
  ListTransactionsDto,
} from './admin-transactions.service';

// GET /admin/transactions: every wallet transaction (listTransactions)
@Controller('admin/transactions')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.FINANCE)
export class AdminTransactionsController {
  constructor(private readonly transactionsService: AdminTransactionsService) {}

  @Get()
  list(@Query() query: ListTransactionsDto) {
    return this.transactionsService.list(query);
  }
}
