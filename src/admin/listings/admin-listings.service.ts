import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Report } from 'src/report/entities/report.entity';
import { notFound } from '../admin-errors';
import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsOptional, IsUUID } from 'class-validator';
import {
  AdminListQueryDto,
  compareBy,
  listEnvelope,
  mergedWindow,
  pageOf,
  parseSort,
  toBoolean,
} from '../admin-query';
import {
  AdminRefsService,
  CampusRef,
  PartyRef,
  partyRef,
  userParty,
} from '../admin-refs.service';
import { AdminHousingService } from '../housing/admin-housing.service';
import { AdminProductsService } from '../products/admin-products.service';
import { AdminServicesService } from '../services/admin-services.service';
import {
  LISTING_KINDS,
  LISTING_SORTS,
  MODERATION_STATUSES,
} from './admin-listing';
import type { ListingKind, ListingRow, ListingSource } from './admin-listing';

export class ListListingsDto extends AdminListQueryDto {
  @IsOptional()
  @IsUUID()
  campusId?: string;

  @IsOptional()
  @IsIn(LISTING_KINDS)
  kind?: ListingKind;

  @IsOptional()
  @IsIn(MODERATION_STATUSES)
  moderationStatus?: (typeof MODERATION_STATUSES)[number];

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsUUID()
  storeId?: string;

  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  reported?: boolean;
}

// The path of GET /admin/listings/{kind}/{listingId}
export class ListingParamsDto {
  @IsIn(LISTING_KINDS)
  kind!: ListingKind;

  @IsUUID()
  listingId!: string;
}

export interface ListingSummary {
  id: string;
  kind: ListingKind;
  title: string;
  priceKobo: number;
  priceUnit: string | null;
  status: string;
  moderationStatus: (typeof MODERATION_STATUSES)[number];
  owner: PartyRef;
  campus: CampusRef | null;
  coverImage: string | null;
  openReports: number;
  createdAt: Date;
}

// GET /admin/listings: products, services and housing in one list. Each kind
// is found by its own service (src/admin/products, services, housing); this
// merges their pages and looks up owners and campuses
@Injectable()
export class AdminListingsService {
  private readonly sources: ListingSource[];

  constructor(
    products: AdminProductsService,
    services: AdminServicesService,
    housing: AdminHousingService,
    private readonly refs: AdminRefsService,
    @InjectRepository(Report) private readonly reportRepo: Repository<Report>,
  ) {
    this.sources = [products, services, housing];
  }

  async list(dto: ListListingsDto) {
    const { page, limit } = pageOf(dto);
    const sort = parseSort(dto.sort, LISTING_SORTS);

    const sources = this.sources.filter(
      (source) => !dto.kind || dto.kind === source.kind,
    );
    const merged = sources.length > 1;
    const window = merged ? mergedWindow(page, limit) : limit;

    const results = await Promise.all(
      sources.map((source) =>
        source.find({
          page: merged ? 1 : page,
          limit: window,
          sort,
          campusId: dto.campusId,
          userId: dto.userId,
          storeId: dto.storeId,
          search: dto.search,
          moderationStatus: dto.moderationStatus,
          reported: dto.reported === true,
        }),
      ),
    );

    const count = results.reduce((sum, result) => sum + result.count, 0);
    let rows = results.flatMap((result) => result.rows);
    if (merged) {
      rows = rows
        .sort(compareBy((listing) => listing[sort.key], sort.descending))
        .slice((page - 1) * limit, page * limit);
    }

    return listEnvelope(await this.summaries(rows), count, page, limit);
  }

  // One listing of the given kind, with its photos and videos (getListing)
  async get(kind: ListingKind, id: string) {
    const source = this.sources.find((s) => s.kind === kind);
    const row = await source?.get(id);
    if (!row) throw notFound(`No ${kind} listing with that ID`);

    const {
      description,
      category,
      condition,
      quantity,
      media,
      moderation,
      ...base
    } = row;
    const [summary] = await this.summaries([base]);

    return {
      status: 'success',
      message: 'OK',
      data: {
        ...summary,
        description,
        category,
        condition,
        quantity,
        media,
        moderation,
        // Listing fees aren't linked to the listing they paid for yet
        listingFeeTransactionId: null,
      },
    };
  }

  private async summaries(rows: ListingRow[]): Promise<ListingSummary[]> {
    const [users, productStores, serviceStores, campuses, reports] =
      await Promise.all([
        this.refs.users(
          rows.filter((row) => !row.storeId).map((r) => r.userId),
        ),
        this.refs.productStores(
          rows.filter((r) => r.kind === 'product').map((r) => r.storeId),
        ),
        this.refs.serviceStores(
          rows.filter((r) => r.kind === 'service').map((r) => r.storeId),
        ),
        this.refs.campuses(rows.map((row) => row.campusId)),
        this.openReports(rows),
      ]);

    return rows.map(({ userId, storeId, campusId, ...row }) => ({
      ...row,
      owner: !storeId
        ? userParty(userId, users)
        : row.kind === 'product'
          ? partyRef('product-store', storeId, productStores)
          : partyRef('service-store', storeId, serviceStores),
      campus: (campusId && campuses.get(campusId)) || null,
      openReports: reports.get(`${row.kind}:${row.id}`) ?? 0,
    }));
  }

  // Open reports from users per listing, keyed "kind:id"
  private async openReports(rows: ListingRow[]) {
    const counts = new Map<string, number>();
    if (!rows.length) return counts;
    const found = await this.reportRepo
      .createQueryBuilder('report')
      .select('report.listingKind', 'kind')
      .addSelect('report.targetId', 'id')
      .addSelect('COUNT(*)', 'count')
      .where("report.targetType = 'listing'")
      .andWhere("report.status = 'open'")
      .andWhere('report.targetId IN (:...ids)', {
        ids: [...new Set(rows.map((row) => row.id))],
      })
      .groupBy('report.listingKind')
      .addGroupBy('report.targetId')
      .getRawMany<{ kind: string; id: string; count: string }>();
    for (const row of found)
      counts.set(`${row.kind}:${row.id}`, Number(row.count));
    return counts;
  }
}
