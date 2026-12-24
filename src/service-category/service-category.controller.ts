import { Controller, Get, Param, Query, ParseUUIDPipe } from '@nestjs/common';
import type IQuery from 'interfaces/query.Interface';
import { ServiceCategoryService } from './service-category.service';

// Read only: categories and handover locations are changed by super-admins
// in the admin back office (admin issue #24)
@Controller('service-categories')
export class ServiceCategoryController {
  constructor(
    private readonly serviceCategoryService: ServiceCategoryService,
  ) {}

  @Get()
  findAll(@Query() query: Partial<IQuery>) {
    if (query.search) query.search = `name,${query.search}`;

    return this.serviceCategoryService.findAllServiceCategories(query);
  }

  @Get(':id')
  findOneById(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: Partial<IQuery>,
  ) {
    return this.serviceCategoryService.findServiceCategoryById(id, query);
  }
}
