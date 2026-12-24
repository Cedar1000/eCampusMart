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
import { AdminFlagsService, ListFlagsDto } from './admin-flags.service';

// Automatic flags, moderators only (admin issue #23): GET /admin/flags and
// POST /admin/flags/{flagId}/dismiss. Acting on a flag is done with the user,
// store and listing actions, which mark it actioned
@Controller('admin/flags')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.MODERATOR)
export class AdminFlagsController {
  constructor(private readonly flags: AdminFlagsService) {}

  @Get()
  list(@Query() query: ListFlagsDto) {
    return this.flags.list(query);
  }

  @Post(':flagId/dismiss')
  @HttpCode(HttpStatus.OK)
  dismiss(
    @Param('flagId', ParseUUIDPipe) id: string,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.flags.dismiss(id, reason, actor);
  }
}
