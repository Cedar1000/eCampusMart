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
import { AdminValidationFilter } from '../admin-validation.filter';
import { CurrentAuditActor } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import {
  AdminReportsService,
  AssignReportDto,
  ListReportsDto,
  ResolveReportDto,
} from './admin-reports.service';

// The reports queue, moderators only (admin issue #21):
// GET /admin/reports, GET /admin/reports/{reportId},
// POST .../assign, POST .../resolve, GET .../messages
@Controller('admin/reports')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.MODERATOR)
export class AdminReportsController {
  constructor(private readonly reports: AdminReportsService) {}

  @Get()
  list(@Query() query: ListReportsDto, @CurrentAuditActor() actor: AuditActor) {
    return this.reports.list(query, actor);
  }

  @Get(':reportId')
  get(@Param('reportId', ParseUUIDPipe) id: string) {
    return this.reports.get(id);
  }

  @Post(':reportId/assign')
  @HttpCode(HttpStatus.OK)
  assign(
    @Param('reportId', ParseUUIDPipe) id: string,
    @Body() { assigneeId }: AssignReportDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.reports.assign(id, assigneeId, actor);
  }

  @Post(':reportId/resolve')
  @HttpCode(HttpStatus.OK)
  resolve(
    @Param('reportId', ParseUUIDPipe) id: string,
    @Body() dto: ResolveReportDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.reports.resolve(id, dto, actor);
  }

  @Get(':reportId/messages')
  messages(
    @Param('reportId', ParseUUIDPipe) id: string,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.reports.messages(id, actor);
  }
}
