import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ActionReasonDto } from '../admin-query';
import { AdminValidationFilter } from '../admin-validation.filter';
import { CurrentAuditActor } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import {
  AdminWalletAdjustmentsService,
  ListWalletAdjustmentsDto,
  RequestWalletAdjustmentDto,
} from './admin-wallet-adjustments.service';

// Manual wallet credits and debits, Finance only (admin issue #17):
// GET /admin/wallet-adjustments, POST /admin/wallet-adjustments (ask),
// GET /admin/wallet-adjustments/{adjustmentId}, and POST .../approve,
// .../reject and .../cancel
@Controller('admin/wallet-adjustments')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.FINANCE)
export class AdminWalletAdjustmentsController {
  constructor(private readonly adjustments: AdminWalletAdjustmentsService) {}

  @Get()
  list(@Query() query: ListWalletAdjustmentsDto) {
    return this.adjustments.list(query);
  }

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  request(
    @Body() dto: RequestWalletAdjustmentDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.adjustments.request(dto, actor);
  }

  @Get(':adjustmentId')
  get(@Param('adjustmentId', ParseUUIDPipe) id: string) {
    return this.adjustments.get(id);
  }

  @Post(':adjustmentId/approve')
  @HttpCode(HttpStatus.OK)
  approve(
    @Param('adjustmentId', ParseUUIDPipe) id: string,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.adjustments.approve(id, reason, actor);
  }

  @Post(':adjustmentId/reject')
  @HttpCode(HttpStatus.OK)
  reject(
    @Param('adjustmentId', ParseUUIDPipe) id: string,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.adjustments.reject(id, reason, actor);
  }

  @Post(':adjustmentId/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param('adjustmentId', ParseUUIDPipe) id: string,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.adjustments.cancel(id, reason, actor);
  }
}
