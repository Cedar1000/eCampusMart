import { Get, Param, Query, Controller, ParseUUIDPipe } from '@nestjs/common';

import { ProductCategoryService } from './product-category.service';
import type IQuery from 'interfaces/query.Interface';

// Read only: categories and handover locations are changed by super-admins
// in the admin back office (admin issue #24)
@Controller('product-categories')
export class ProductCategoryController {
  constructor(
    private readonly productCategoryService: ProductCategoryService,
  ) {}

  @Get()
  findAll(@Query() query: Partial<IQuery>) {
    if (query.search) {
      query.search = `name,${query.search}`;
    }

    return this.productCategoryService.findAllProductCategories(query);
  }

  @Get(':id')
  findOneById(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: Partial<IQuery>,
  ) {
    return this.productCategoryService.findProductCategoryById(id, query);
  }
}
