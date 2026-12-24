import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Param,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ActionReasonDto } from '../admin-query';
import { AdminValidationFilter } from '../admin-validation.filter';
import { CurrentAuditActor } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import {
  AdminStoreActionsService,
  ExtendTrialDto,
  GrantPlanDto,
} from './admin-store-actions.service';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import {
  AdminStoresService,
  ListStoresDto,
  StoreParamsDto,
} from './admin-stores.service';

// GET /admin/stores: product and service stores in one list (listStores)
// GET /admin/stores/{kind}/{storeId}: one store's customer 360 (getStore)
// POST /admin/stores/{kind}/{storeId}/extend-trial, grant-plan, close
// (admin issue #15), each with its own roles
@Controller('admin/stores')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
export class AdminStoresController {
  constructor(
    private readonly storesService: AdminStoresService,
    private readonly actions: AdminStoreActionsService,
  ) {}

  @Get()
  list(@Query() query: ListStoresDto) {
    return this.storesService.list(query);
  }

  @Get(':kind/:storeId')
  get(@Param() { kind, storeId }: StoreParamsDto) {
    return this.storesService.get(kind, storeId);
  }

  @Post(':kind/:storeId/extend-trial')
  @HttpCode(HttpStatus.OK)
  @StaffRoles(StaffRole.SUPPORT, StaffRole.FINANCE)
  extendTrial(
    @Param() { kind, storeId }: StoreParamsDto,
    @Body() dto: ExtendTrialDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.actions.extendTrial(kind, storeId, dto, actor);
  }

  @Post(':kind/:storeId/grant-plan')
  @HttpCode(HttpStatus.OK)
  @StaffRoles(StaffRole.FINANCE)
  grantPlan(
    @Param() { kind, storeId }: StoreParamsDto,
    @Body() dto: GrantPlanDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.actions.grantPlan(kind, storeId, dto, actor);
  }

  @Post(':kind/:storeId/close')
  @HttpCode(HttpStatus.OK)
  @StaffRoles(StaffRole.MODERATOR)
  close(
    @Param() { kind, storeId }: StoreParamsDto,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.actions.close(kind, storeId, reason, actor);
  }
}
