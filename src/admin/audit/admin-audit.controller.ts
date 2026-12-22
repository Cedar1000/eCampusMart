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
import { StaffAuthGuard } from '../auth/staff-auth.guard';
import { AdminAuditService, ListAuditLogDto } from './admin-audit.service';

// The audit log, read-only (contract tag "Audit log"). No @StaffRoles: only
// super-admins may read it
@Controller('admin/audit-log')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
export class AdminAuditController {
  constructor(private readonly auditService: AdminAuditService) {}

  @Get()
  list(@Query() query: ListAuditLogDto) {
    return this.auditService.list(query);
  }

  @Get(':entryId')
  get(@Param('entryId', ParseUUIDPipe) id: string) {
    return this.auditService.get(id);
  }
}
