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
import {
  AdminBroadcastsService,
  CreateBroadcastDto,
  ListBroadcastsDto,
} from './admin-broadcasts.service';

// Push broadcasts, super-admin only (admin issue #25): GET and POST
// /admin/broadcasts, GET /admin/broadcasts/{id}, POST .../cancel
@Controller('admin/broadcasts')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles()
export class AdminBroadcastsController {
  constructor(private readonly broadcasts: AdminBroadcastsService) {}

  @Get()
  list(@Query() query: ListBroadcastsDto) {
    return this.broadcasts.list(query);
  }

  @Post()
  create(
    @Body() dto: CreateBroadcastDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.broadcasts.create(dto, actor);
  }

  @Get(':broadcastId')
  get(@Param('broadcastId', ParseUUIDPipe) id: string) {
    return this.broadcasts.get(id);
  }

  @Post(':broadcastId/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param('broadcastId', ParseUUIDPipe) id: string,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.broadcasts.cancel(id, reason, actor);
  }
}
