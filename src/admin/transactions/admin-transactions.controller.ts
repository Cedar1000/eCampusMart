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
import {
  AdminTransactionsService,
  ListTransactionsDto,
} from './admin-transactions.service';

// GET /admin/transactions: every wallet transaction (listTransactions)
// GET /admin/transactions/{transactionId}: one transaction (getTransaction)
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

  @Get(':transactionId')
  get(@Param('transactionId', ParseUUIDPipe) id: string) {
    return this.transactionsService.get(id);
  }
}
