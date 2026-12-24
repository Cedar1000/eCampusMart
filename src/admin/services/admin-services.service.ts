import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type IQuery from 'interfaces/query.Interface';
import { Service } from 'src/service/entities/service.entity';
import { ServiceService } from 'src/service/service.service';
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

// Service listings for /admin/listings, through the app's ServiceService.findAll
@Injectable()
export class AdminServicesService implements ListingSource {
  readonly kind = 'service' as const;

  constructor(
    private readonly serviceService: ServiceService,
    @InjectRepository(Service)
    private readonly serviceRepo: Repository<Service>,
  ) {}

  async find(query: ListingQuery): Promise<ListingPage> {
    const result = await this.serviceService.findAll(
      {
        page: String(query.page),
        limit: String(query.limit),
        sort: factorySort(COLUMNS[query.sort.key], query.sort.descending),
        relations: 'images',
      },
      defined({
        moderationStatus: query.moderationStatus,
        campusId: query.campusId,
        ownerId: query.userId,
        storeId: query.storeId,
      }),
      listingAnyOf(COLUMNS.title, query, this.kind),
    );

    return {
      count: result.count as number,
      rows: (result.data as Service[]).map((service) => this.row(service)),
    };
  }

  // Through ServiceService.findOne, as GET /services/:id
  async get(id: string): Promise<ListingDetailRow | null> {
    const service = await orNull<Service>(
      this.serviceService.findOne(id, {
        relations: 'images,category',
      } as IQuery),
    );
    if (!service) return null;

    return {
      ...this.row(service),
      description: service.description ?? null,
      category: service.category?.name ?? null,
      condition: null,
      quantity: null,
      moderation: moderationOf(
        await this.serviceRepo.findOne({
          where: { id },
          select: [...MODERATION_COLUMNS],
        }),
      ),
      media: mediaOf(service.images),
    };
  }

  private row(service: Service) {
    return {
      kind: this.kind,
      id: service.id,
      title: service.title ?? '',
      priceKobo: nairaToKobo(service.price),
      priceUnit: service.priceUnit ?? null,
      status: service.status,
      userId: service.ownerId ?? '',
      storeId: service.storeId ?? null,
      campusId: service.campusId ?? null,
      coverImage: coverOf(service.images),
      moderationStatus: service.moderationStatus ?? 'visible',
      createdAt: service.createdAt,
    };
  }
}
