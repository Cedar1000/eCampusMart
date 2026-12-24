import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type IQuery from 'interfaces/query.Interface';
import { Product } from 'src/product/entities/product.entity';
import { ProductService } from 'src/product/product.service';
import { defined, factorySort, nairaToKobo } from '../admin-query';
import {
  coverOf,
  ListingDetailRow,
  ListingPage,
  ListingQuery,
  ListingSortKey,
  ListingSource,
  listingAnyOf,
  mediaOf,
  MODERATION_COLUMNS,
  moderationOf,
  orNull,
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

  constructor(
    private readonly productService: ProductService,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
  ) {}

  async find(query: ListingQuery): Promise<ListingPage> {
    const result = await this.productService.findAll(
      {
        page: String(query.page),
        limit: String(query.limit),
        sort: factorySort(COLUMNS[query.sort.key], query.sort.descending),
        relations: 'images',
      },
      defined({
        moderationStatus: query.moderationStatus,
        campusId: query.campusId,
        userId: query.userId,
        storeId: query.storeId,
      }),
      listingAnyOf(COLUMNS.title, query, this.kind),
    );

    return {
      count: result.count as number,
      rows: (result.data as Product[]).map((product) => this.row(product)),
    };
  }

  // Through ProductService.findOne, as GET /products/:id
  async get(id: string): Promise<ListingDetailRow | null> {
    const product = await orNull<Product>(
      this.productService.findOne(id, {
        relations: 'images,category',
      } as IQuery),
    );
    if (!product) return null;

    return {
      ...this.row(product),
      description: product.description ?? null,
      category: product.category?.name ?? null,
      condition: product.condition ?? null,
      quantity: product.quantity ?? null,
      moderation: moderationOf(
        await this.productRepo.findOne({
          where: { id },
          select: [...MODERATION_COLUMNS],
        }),
      ),
      media: mediaOf(product.images),
    };
  }

  private row(product: Product) {
    return {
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
      moderationStatus: product.moderationStatus ?? 'visible',
      createdAt: product.createdAt,
    };
  }
}
