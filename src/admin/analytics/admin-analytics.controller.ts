import {
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  Query,
  Res,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AdminValidationFilter } from '../admin-validation.filter';
import { CurrentAuditActor } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import {
  AdminAnalyticsService,
  DateRangeDto,
  MarketplaceAnalyticsDto,
  SupportAnalyticsDto,
} from './admin-analytics.service';
import { AdminExportsService, DATASETS } from './admin-exports.service';
import type { Dataset } from './admin-exports.service';

const DATASET_ENUM = Object.fromEntries(DATASETS.map((d) => [d, d]));

// Per-campus numbers and CSV downloads (admin issue #29), and support
// numbers (#30): GET /admin/analytics/marketplace (finance),
// GET /admin/analytics/support (support, moderator) and
// GET /admin/exports/{dataset} (each dataset as its list)
@Controller('admin')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
export class AdminAnalyticsController {
  constructor(
    private readonly analytics: AdminAnalyticsService,
    private readonly exports: AdminExportsService,
  ) {}

  @Get('analytics/marketplace')
  @StaffRoles(StaffRole.FINANCE)
  marketplace(@Query() query: MarketplaceAnalyticsDto) {
    return this.analytics.marketplace(query);
  }

  @Get('analytics/support')
  @StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR)
  support(@Query() query: SupportAnalyticsDto) {
    return this.analytics.support(query);
  }

  // Each dataset checks its own roles
  @Get('exports/:dataset')
  @StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
  async export(
    @Param('dataset', new ParseEnumPipe(DATASET_ENUM)) dataset: Dataset,
    @Query() query: DateRangeDto,
    @CurrentAuditActor() actor: AuditActor,
    @Res() res: Response,
  ) {
    const { filename, csv } = await this.exports.export(dataset, query, actor);
    res
      .status(200)
      .set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
      })
      .send(csv);
  }
}
