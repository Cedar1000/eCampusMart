import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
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
  AdminConfigService,
  CampusInputDto,
  LocationInputDto,
} from '../config/admin-config.service';
import { StaffRole } from '../entities/staff.entity';
import {
  AdminCampusesService,
  ListCampusesDto,
} from './admin-campuses.service';

// GET /admin/campuses (listCampuses): every role reads campuses, for filters.
// Adding and editing campuses and their handover locations is super-admin
// only (admin issue #24)
@Controller('admin')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
export class AdminCampusesController {
  constructor(
    private readonly campusesService: AdminCampusesService,
    private readonly config: AdminConfigService,
  ) {}

  @Get('campuses')
  list(@Query() query: ListCampusesDto) {
    return this.campusesService.list(query);
  }

  @Post('campuses')
  @StaffRoles()
  create(@Body() dto: CampusInputDto, @CurrentAuditActor() actor: AuditActor) {
    return this.config.createCampus(dto, actor);
  }

  @Patch('campuses/:campusId')
  @StaffRoles()
  update(
    @Param('campusId', ParseUUIDPipe) id: string,
    @Body() dto: CampusInputDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.config.updateCampus(id, dto, actor);
  }

  @Get('campuses/:campusId/locations')
  locations(@Param('campusId', ParseUUIDPipe) id: string) {
    return this.config.listLocations(id);
  }

  @Post('campuses/:campusId/locations')
  @StaffRoles()
  createLocation(
    @Param('campusId', ParseUUIDPipe) id: string,
    @Body() dto: LocationInputDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.config.createLocation(id, dto, actor);
  }

  @Patch('campus-locations/:locationId')
  @StaffRoles()
  renameLocation(
    @Param('locationId', ParseUUIDPipe) id: string,
    @Body() dto: LocationInputDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.config.renameLocation(id, dto, actor);
  }

  @Delete('campus-locations/:locationId')
  @HttpCode(HttpStatus.OK)
  @StaffRoles()
  deleteLocation(
    @Param('locationId', ParseUUIDPipe) id: string,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.config.deleteLocation(id, reason, actor);
  }
}
