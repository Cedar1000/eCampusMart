import {
  Get,
  Post,
  Body,
  Query,
  Patch,
  Param,
  Delete,
  Controller,
  UseGuards,
  UseInterceptors,
  ParseUUIDPipe,
  BadRequestException,
  HttpCode,
} from '@nestjs/common';

import { ProductService, ownerListingStatuses } from './product.service';

import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { RestockProductDto } from './dto/restock-product.dto';

import type IQuery from 'interfaces/query.Interface';
import { CurrentUser } from 'src/auth/decorators/get-current-user.decorator';
import { withRelations } from 'utils/withRelations';
import { User } from 'src/auth/entities/user.entity';

import { ProductUserDetailsInterceptor } from './interceptors/product-user-details.interceptor';
import { ValidProductStoreGuard } from './guards/valid-product-store.guard';
import { ValidProductCategoryGuard } from './guards/valid-product-category.guard';
import { IncludeIsLikedInterceptor } from './interceptors/has-liked-product.interceptor';
import { ValidProductOwnerGuard } from './guards/valid-product-owner.guard';
import { HasProductUploadBalanceGuard } from './guards/has-product-upload-balance.guard';
import { HasCampusGuard } from 'src/common/guards/has-campus.guard';
import {
  assertListingVisible,
  visibleListingsFor,
} from 'src/suspension/listing-visibility';
import { BlockService } from 'src/block/block.service';

@Controller('products')
export class ProductController {
  constructor(
    private readonly productService: ProductService,
    private readonly blocks: BlockService,
  ) {}

  @Post()
  @UseGuards(
    HasCampusGuard,
    HasProductUploadBalanceGuard,
    ValidProductStoreGuard,
    ValidProductCategoryGuard,
  )
  create(
    @Body() createProductDto: CreateProductDto,
    @CurrentUser() user: User,
  ) {
    createProductDto.userId = user.id;
    createProductDto.campusId = user.campusId;

    // Set by the server: a store product needs a store (ValidProductStoreGuard
    // checks it exists and is the caller's)
    createProductDto.isStoreProduct = !!createProductDto.storeId;

    return this.productService.create(createProductDto);
  }

  @Post('create-store-product')
  @UseGuards(
    HasCampusGuard,
    HasProductUploadBalanceGuard,
    ValidProductStoreGuard,
  )
  createStoreProduct(
    @Body() createProductDto: CreateProductDto,
    @CurrentUser() user: User,
  ) {
    if (!createProductDto.storeId) {
      throw new BadRequestException(
        'storeId is required when creating a store product',
      );
    }

    createProductDto.userId = user.id;
    createProductDto.campusId = user.campusId;
    createProductDto.isStoreProduct = true;

    return this.productService.create(createProductDto);
  }

  // Only products on sale, except for the caller's own: listing their store
  // (?storeId=) or themselves (?userId=) also shows what's sold out, so they
  // can restock it. ?status= picks one of those
  @Get()
  @UseInterceptors(ProductUserDetailsInterceptor, IncludeIsLikedInterceptor)
  async findAll(@Query() query: IQuery, @CurrentUser() user: User) {
    query.relations = withRelations(query.relations, ['images'], ['store']);

    const { storeId } = query as { storeId?: unknown };
    const isOwner =
      query.userId === user.id ||
      (typeof storeId === 'string' &&
        (await this.productService.ownsStore(storeId, user.id)));

    query.status = isOwner ? ownerListingStatuses(query.status) : 'active';

    if (query.search) {
      query.search = `name,${query.search}-description,${query.search}`;
    }
    // Others never see a suspended or banned owner's products, nor those of
    // someone they've blocked or been blocked by
    return this.productService.findAll(
      query,
      isOwner ? {} : visibleListingsFor('product', user?.id),
    );
  }

  @Get('/my-listings')
  @UseInterceptors(ProductUserDetailsInterceptor)
  // The caller's products on sale and sold out, each with its status.
  // ?status=out-of-stock (or active) picks one
  myListings(@Query() query: IQuery, @CurrentUser() user: User) {
    query.relations = withRelations(query.relations, ['images'], ['store']);
    query.status = ownerListingStatuses(query.status);
    query.userId = user.id;
    return this.productService.findAll(query);
  }

  @Get(':id')
  @UseInterceptors(ProductUserDetailsInterceptor, IncludeIsLikedInterceptor)
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: IQuery,
    @CurrentUser() user: User,
  ) {
    query.relations = withRelations(query.relations, ['images'], ['store']);
    return this.productService
      .findOne(id, query)
      .then(assertListingVisible(user?.id))
      .then(this.blocks.hideFrom(user?.id));
  }

  @Patch(':id')
  @UseGuards(ValidProductOwnerGuard, ValidProductStoreGuard)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateProductDto: UpdateProductDto,
  ) {
    const { storeId } = updateProductDto;

    // Stock is only added through restock, which charges the fee per unit
    if (updateProductDto.quantity !== undefined) {
      throw new BadRequestException(
        'quantity can only be changed by restocking: use POST /products/:id/restock',
      );
    }

    // Only changes with storeId: moving into a store makes it a store product,
    // and storeId: null takes it out. Never taken from the app on its own
    if (storeId === undefined) delete updateProductDto.isStoreProduct;
    else updateProductDto.isStoreProduct = !!storeId;

    return this.productService.update(id, updateProductDto);
  }

  // Adds units to the product and charges the upload fee per unit from the
  // owner's wallet
  @Post(':id/restock')
  @HttpCode(200)
  @UseGuards(ValidProductOwnerGuard)
  restock(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() { quantity }: RestockProductDto,
    @CurrentUser() user: User,
  ) {
    return this.productService.restock(id, user.id, quantity);
  }

  @Delete(':id')
  @UseGuards(ValidProductOwnerGuard)
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.productService.remove(id);
  }
}
