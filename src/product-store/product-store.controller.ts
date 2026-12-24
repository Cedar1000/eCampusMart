import {
  NotFoundException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
  UsePipes,
  ValidationPipe,
  ParseUUIDPipe,
} from '@nestjs/common';
import type IQuery from 'interfaces/query.Interface';
import { CurrentUser } from 'src/auth/decorators/get-current-user.decorator';
import { User } from 'src/auth/entities/user.entity';
import { IsNull } from 'typeorm';
import { ProductStore } from './entities/product-store.entity';
import { ProductStoreService } from './product-store.service';
import { CreateProductStoreDto } from './dto/create-product-store.dto';
import { UpdateProductStoreDto } from './dto/update-product-store.dto';
import { ValidProductCategoryGuard } from 'src/product/guards/valid-product-category.guard';
import { UniqueProductStoreGuard } from './guards/unique-product-store.guard';
import { IncludeCampusInterceptor } from './interceptors/include-campus.interceptor';

@Controller('product-stores')
export class ProductStoreController {
  constructor(private readonly productStoreService: ProductStoreService) {}

  @Post()
  @UsePipes(ValidationPipe)
  @UseGuards(UniqueProductStoreGuard, ValidProductCategoryGuard)
  create(
    @Body() createProductStoreDto: CreateProductStoreDto,
    @CurrentUser() user: User,
  ) {
    createProductStoreDto.userId = user.id;
    createProductStoreDto.campusId = user.campusId;

    return this.productStoreService.create(createProductStoreDto);
  }

  @Get()
  findAll(@Query() query: Partial<IQuery>, @CurrentUser() user: User) {
    if (query.search) query.search = `name,${query.search}`;

    // Stores staff closed are hidden from everyone but their owner
    const own = (query as { userId?: unknown }).userId === user?.id;
    return this.productStoreService.findAll(
      query,
      own ? {} : { closedAt: IsNull() },
    );
  }

  @Get('my-store')
  @UseInterceptors(IncludeCampusInterceptor)
  findMine(@CurrentUser() user: User) {
    return this.productStoreService.findMine(user.id);
  }

  @Get(':id')
  @UseInterceptors(IncludeCampusInterceptor)
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: Partial<IQuery>,
    @CurrentUser() user: User,
  ) {
    const result = await this.productStoreService.findOne(id, query);
    const store = result.data as ProductStore;
    // A closed store answers like one that doesn't exist, except to its owner
    if (store.closedAt && store.userId !== user?.id) {
      throw new NotFoundException('No resource with that ID');
    }
    return result;
  }

  @Patch(':id')
  @UsePipes(ValidationPipe)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateProductStoreDto: UpdateProductStoreDto,
    @CurrentUser() user: User,
  ) {
    return this.productStoreService.update(id, updateProductStoreDto, user.id);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) {
    return this.productStoreService.remove(id, user.id);
  }
}
