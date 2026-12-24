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
import { StaffRole } from '../entities/staff.entity';
import {
  AdminHelpArticlesService,
  HelpArticleInputDto,
  ListHelpArticlesAdminDto,
} from './admin-help-articles.service';

// The Help Centre editor, Support only (admin issue #26)
@Controller('admin/help-articles')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT)
export class AdminHelpArticlesController {
  constructor(private readonly articles: AdminHelpArticlesService) {}

  @Get()
  list(@Query() query: ListHelpArticlesAdminDto) {
    return this.articles.list(query);
  }

  @Post()
  create(
    @Body() dto: HelpArticleInputDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.articles.create(dto, actor);
  }

  @Get(':articleId')
  get(@Param('articleId', ParseUUIDPipe) id: string) {
    return this.articles.get(id);
  }

  @Patch(':articleId')
  update(
    @Param('articleId', ParseUUIDPipe) id: string,
    @Body() dto: HelpArticleInputDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.articles.update(id, dto, actor);
  }

  @Delete(':articleId')
  @HttpCode(HttpStatus.OK)
  remove(
    @Param('articleId', ParseUUIDPipe) id: string,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.articles.remove(id, reason, actor);
  }

  @Post(':articleId/publish')
  @HttpCode(HttpStatus.OK)
  publish(
    @Param('articleId', ParseUUIDPipe) id: string,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.articles.setStatus(id, 'published', reason, actor);
  }

  @Post(':articleId/unpublish')
  @HttpCode(HttpStatus.OK)
  unpublish(
    @Param('articleId', ParseUUIDPipe) id: string,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.articles.setStatus(id, 'draft', reason, actor);
  }
}
