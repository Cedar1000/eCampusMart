import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type IQuery from 'interfaces/query.Interface';
import { Housing } from 'src/housing/entities/housing.entity';
import { HousingService } from 'src/housing/housing.service';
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
  title: 'title',
};

// Housing for /admin/listings, through the app's HousingService.findAll
@Injectable()
export class AdminHousingService implements ListingSource {
  readonly kind = 'housing' as const;

  constructor(
    private readonly housingService: HousingService,
    @InjectRepository(Housing)
    private readonly housingRepo: Repository<Housing>,
  ) {}

  async find(query: ListingQuery): Promise<ListingPage> {
    // Housing has no store, so a store filter matches none
    const nothing = query.nothing || !!query.storeId;

    const result = await this.housingService.findAll(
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
      }),
      listingAnyOf(COLUMNS.title, { ...query, nothing }, this.kind),
    );

    return {
      count: result.count as number,
      rows: (result.data as Housing[]).map((housing) => this.row(housing)),
    };
  }

  // Through HousingService.findOne, as GET /housing/:id. Housing has no
  // category table: the house type stands in for it
  async get(id: string): Promise<ListingDetailRow | null> {
    const housing = await orNull<Housing>(
      this.housingService.findOne(id, { relations: 'images' } as IQuery),
    );
    if (!housing) return null;

    return {
      ...this.row(housing),
      description: housing.description ?? null,
      category: housing.houseType ?? null,
      condition: null,
      quantity: null,
      moderation: moderationOf(
        await this.housingRepo.findOne({
          where: { id },
          select: [...MODERATION_COLUMNS],
        }),
      ),
      media: mediaOf(housing.images),
    };
  }

  private row(housing: Housing) {
    return {
      kind: this.kind,
      id: housing.id,
      title: housing.title,
      priceKobo: nairaToKobo(housing.price),
      priceUnit: housing.pricePeriod ?? null,
      status: housing.status,
      userId: housing.userId,
      storeId: null,
      campusId: housing.campusId,
      coverImage: coverOf(housing.images),
      moderationStatus: housing.moderationStatus ?? 'visible',
      createdAt: housing.createdAt,
    };
  }
}
