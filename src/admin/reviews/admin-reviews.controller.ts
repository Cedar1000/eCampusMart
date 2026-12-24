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
import { AdminReviewsService, ListReviewsDto } from './admin-reviews.service';

// Review moderation, moderators only (admin issue #22): GET /admin/reviews,
// POST /admin/reviews/{reviewId}/remove and .../restore
@Controller('admin/reviews')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.MODERATOR)
export class AdminReviewsController {
  constructor(private readonly reviews: AdminReviewsService) {}

  @Get()
  list(@Query() query: ListReviewsDto) {
    return this.reviews.list(query);
  }

  @Post(':reviewId/remove')
  @HttpCode(HttpStatus.OK)
  remove(
    @Param('reviewId', ParseUUIDPipe) id: string,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.reviews.act('remove', id, reason, actor);
  }

  @Post(':reviewId/restore')
  @HttpCode(HttpStatus.OK)
  restore(
    @Param('reviewId', ParseUUIDPipe) id: string,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.reviews.act('restore', id, reason, actor);
  }
}
