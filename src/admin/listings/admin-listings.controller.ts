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
import { AdminListingActionsService } from './admin-listing-actions.service';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import {
  AdminListingsService,
  ListingParamsDto,
  ListListingsDto,
} from './admin-listings.service';

// GET /admin/listings: products, services and housing in one list (listListings)
// GET /admin/listings/{kind}/{listingId}: one listing (getListing)
// POST /admin/listings/{kind}/{listingId}/hide, unhide, remove: moderators
// (admin issue #14)
@Controller('admin/listings')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR)
export class AdminListingsController {
  constructor(
    private readonly listingsService: AdminListingsService,
    private readonly actions: AdminListingActionsService,
  ) {}

  @Get()
  list(@Query() query: ListListingsDto) {
    return this.listingsService.list(query);
  }

  @Get(':kind/:listingId')
  get(@Param() { kind, listingId }: ListingParamsDto) {
    return this.listingsService.get(kind, listingId);
  }

  @Post(':kind/:listingId/hide')
  @HttpCode(HttpStatus.OK)
  @StaffRoles(StaffRole.MODERATOR)
  hide(
    @Param() { kind, listingId }: ListingParamsDto,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.actions.act('hide', kind, listingId, reason, actor);
  }

  @Post(':kind/:listingId/unhide')
  @HttpCode(HttpStatus.OK)
  @StaffRoles(StaffRole.MODERATOR)
  unhide(
    @Param() { kind, listingId }: ListingParamsDto,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.actions.act('unhide', kind, listingId, reason, actor);
  }

  @Post(':kind/:listingId/remove')
  @HttpCode(HttpStatus.OK)
  @StaffRoles(StaffRole.MODERATOR)
  remove(
    @Param() { kind, listingId }: ListingParamsDto,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.actions.act('remove', kind, listingId, reason, actor);
  }
}
