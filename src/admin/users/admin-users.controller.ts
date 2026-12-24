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
import { AdminValidationFilter } from '../admin-validation.filter';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import { CurrentAuditActor } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import {
  AdminUserActionsService,
  SuspendUserDto,
  UserActionReasonDto,
} from './admin-user-actions.service';
import { AdminUsersService, ListUsersDto } from './admin-users.service';

// GET /admin/users: find users (listUsers)
// GET /admin/users/{userId}: one user's customer 360 (getUser)
// POST /admin/users/{userId}/suspend, unsuspend, ban, unban, force-logout and
// clear-pin-lock (admin issue #13), each with its own roles
@Controller('admin/users')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
export class AdminUsersController {
  constructor(
    private readonly usersService: AdminUsersService,
    private readonly actions: AdminUserActionsService,
  ) {}

  @Get()
  list(@Query() query: ListUsersDto) {
    return this.usersService.list(query);
  }

  @Get(':userId')
  get(@Param('userId', ParseUUIDPipe) id: string) {
    return this.usersService.get(id);
  }

  @Post(':userId/suspend')
  @HttpCode(HttpStatus.OK)
  @StaffRoles(StaffRole.MODERATOR)
  suspend(
    @Param('userId', ParseUUIDPipe) id: string,
    @Body() dto: SuspendUserDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.actions.suspend(id, dto, actor);
  }

  @Post(':userId/unsuspend')
  @HttpCode(HttpStatus.OK)
  @StaffRoles(StaffRole.MODERATOR)
  unsuspend(
    @Param('userId', ParseUUIDPipe) id: string,
    @Body() dto: UserActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.actions.unsuspend(id, dto, actor);
  }

  @Post(':userId/ban')
  @HttpCode(HttpStatus.OK)
  @StaffRoles(StaffRole.MODERATOR)
  ban(
    @Param('userId', ParseUUIDPipe) id: string,
    @Body() dto: UserActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.actions.ban(id, dto, actor);
  }

  // Super-admin only
  @Post(':userId/unban')
  @HttpCode(HttpStatus.OK)
  @StaffRoles()
  unban(
    @Param('userId', ParseUUIDPipe) id: string,
    @Body() dto: UserActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.actions.unban(id, dto, actor);
  }

  @Post(':userId/force-logout')
  @HttpCode(HttpStatus.OK)
  @StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR)
  forceLogout(
    @Param('userId', ParseUUIDPipe) id: string,
    @Body() dto: UserActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.actions.forceLogout(id, dto, actor);
  }

  @Post(':userId/clear-pin-lock')
  @HttpCode(HttpStatus.OK)
  @StaffRoles(StaffRole.SUPPORT, StaffRole.FINANCE)
  clearPinLock(
    @Param('userId', ParseUUIDPipe) id: string,
    @Body() dto: UserActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.actions.clearPinLock(id, dto, actor);
  }
}
