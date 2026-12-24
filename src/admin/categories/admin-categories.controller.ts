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
import { ActionReasonDto, validationFailed } from '../admin-query';
import { CurrentAuditActor } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import {
  AdminConfigService,
  CATEGORY_KINDS,
  CreateCategoryDto,
  RenameCategoryDto,
} from '../config/admin-config.service';
import type { CategoryKind } from '../config/admin-config.service';
import { AdminValidationFilter } from '../admin-validation.filter';
import { StaffAuthGuard, StaffRoles } from '../auth/staff-auth.guard';
import { StaffRole } from '../entities/staff.entity';
import {
  AdminCategoriesService,
  ListCategoriesDto,
} from './admin-categories.service';

// GET /admin/categories (listCategories): every role reads categories.
// Adding, renaming and deleting them is super-admin only (admin issue #24)
@Controller('admin/categories')
@UseGuards(StaffAuthGuard)
@UseFilters(AdminValidationFilter)
@StaffRoles(StaffRole.SUPPORT, StaffRole.MODERATOR, StaffRole.FINANCE)
export class AdminCategoriesController {
  constructor(
    private readonly categoriesService: AdminCategoriesService,
    private readonly config: AdminConfigService,
  ) {}

  @Get()
  list(@Query() query: ListCategoriesDto) {
    return this.categoriesService.list(query);
  }

  @Post()
  @StaffRoles()
  create(
    @Body() dto: CreateCategoryDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.config.createCategory(dto, actor);
  }

  @Patch(':kind/:categoryId')
  @StaffRoles()
  rename(
    @Param('kind') kind: string,
    @Param('categoryId', ParseUUIDPipe) id: string,
    @Body() dto: RenameCategoryDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.config.renameCategory(this.kindOf(kind), id, dto, actor);
  }

  @Delete(':kind/:categoryId')
  @HttpCode(HttpStatus.OK)
  @StaffRoles()
  remove(
    @Param('kind') kind: string,
    @Param('categoryId', ParseUUIDPipe) id: string,
    @Body() { reason }: ActionReasonDto,
    @CurrentAuditActor() actor: AuditActor,
  ) {
    return this.config.deleteCategory(this.kindOf(kind), id, reason, actor);
  }

  private kindOf(kind: string): CategoryKind {
    if (!(CATEGORY_KINDS as readonly string[]).includes(kind)) {
      throw validationFailed('kind must be product or service');
    }
    return kind as CategoryKind;
  }
}
