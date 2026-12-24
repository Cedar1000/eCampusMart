import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Param,
  ParseUUIDPipe,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ActionReasonDto } from '../admin-query';
import { AdminValidationFilter } from '../admin-validation.filter';
import { CurrentAuditActor } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import { AdminPayoutsService, ApprovePayoutDto } from './admin-payouts.service';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import {
  AdminTransactionsService,
  ListTransactionsDto,
} from './admin-transactions.service';

// GET /admin/transactions: every wallet transaction (listTransactions)
// GET /admin/transactions/{transactionId}: one transaction (getTransaction)
// POST /admin/transactions/{transactionId}/approve-payout, retry-payout,
// mark-payout-failed: finance (admin issue #16)
@Controller('admin/transactions')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.FINANCE)
export class AdminTransactionsController {
  constructor(
    private readonly transactionsService: AdminTransactionsService,
    private readonly payouts: AdminPayoutsService,
  ) {}

  @Get()
  list(@Query() query: ListTransactionsDto) {
    return this.transactionsService.list(query);
  }

  @Get(':transactionId')
  get(@Param('transactionId', ParseUUIDPipe) id: string) {
    return this.transactionsService.get(id);
  }

  @Post(':transactionId/approve-payout')
  @HttpCode(HttpStatus.OK)
  @StaffRoles(StaffRole.FINANCE)
  approvePayout(
    @Param('transactionId', ParseUUIDPipe) id: string,
    @Body() dto: ApprovePayoutDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.payouts.approve(id, dto, actor);
  }

  @Post(':transactionId/retry-payout')
  @HttpCode(HttpStatus.OK)
  @StaffRoles(StaffRole.FINANCE)
  retryPayout(
    @Param('transactionId', ParseUUIDPipe) id: string,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.payouts.retry(id, reason, actor);
  }

  @Post(':transactionId/mark-payout-failed')
  @HttpCode(HttpStatus.OK)
  @StaffRoles(StaffRole.FINANCE)
  markPayoutFailed(
    @Param('transactionId', ParseUUIDPipe) id: string,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.payouts.markFailed(id, reason, actor);
  }
}
