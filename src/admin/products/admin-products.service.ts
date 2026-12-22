import { Injectable } from '@nestjs/common';
import { Product } from 'src/product/entities/product.entity';
import { ProductService } from 'src/product/product.service';
import { defined, factorySort, nairaToKobo } from '../admin-query';
import {
  coverOf,
  ListingPage,
  ListingQuery,
  ListingSortKey,
  ListingSource,
  listingAnyOf,
} from '../listings/admin-listing';

const COLUMNS: Record<ListingSortKey, string> = {
  createdAt: 'createdAt',
  priceKobo: 'price',
  title: 'name',
};

// Products for /admin/listings, through the app's ProductService.findAll
@Injectable()
export class AdminProductsService implements ListingSource {
  readonly kind = 'product' as const;

  constructor(private readonly productService: ProductService) {}

  async find(query: ListingQuery): Promise<ListingPage> {
    const result = await this.productService.findAll(
      {
        page: String(query.page),
        limit: String(query.limit),
        sort: factorySort(COLUMNS[query.sort.key], query.sort.descending),
        relations: 'images',
      },
      defined({
        campusId: query.campusId,
        userId: query.userId,
        storeId: query.storeId,
      }),
      listingAnyOf(COLUMNS.title, query),
    );

    return {
      count: result.count as number,
      rows: (result.data as Product[]).map((product) => ({
        kind: this.kind,
        id: product.id,
        title: product.name,
        priceKobo: nairaToKobo(product.price),
        priceUnit: null,
        status: product.status,
        userId: product.userId,
        storeId: product.storeId ?? null,
        campusId: product.campusId,
        coverImage: coverOf(product.images),
        createdAt: product.createdAt,
      })),
    };
  }
}
