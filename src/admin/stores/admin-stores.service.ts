import { Injectable } from '@nestjs/common';
import { notFound } from '../admin-errors';
import { InjectRepository } from '@nestjs/typeorm';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsOptional,
  IsUUID,
} from 'class-validator';
import { In, IsNull, Not, Repository } from 'typeorm';
import { Order } from 'src/order/entities/order.entity';
import { Report } from 'src/report/entities/report.entity';
import { ProductCategory } from 'src/product-category/entities/product-category.entity';
import { Product } from 'src/product/entities/product.entity';
import { ServiceCategory } from 'src/service-category/entities/service-category.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { ProductStoreService } from 'src/product-store/product-store.service';
import { Service } from 'src/service/entities/service.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { ServiceStoreService } from 'src/service-store/service-store.service';
import {
  getTrialEnd,
  isInFreeMonth,
  isRunningTrial,
  PAID_STATUSES,
} from 'src/service-store/store-visibility';
import { SubscriptionPlan } from 'src/subscription-plan/entities/subscription-plan.entity';
import { Subscription } from 'src/subscription/entities/subscription.entity';
import { SubscriptionStatus } from 'src/subscription/enums/subscription-status.enum';
import {
  AdminListQueryDto,
  compareBy,
  containing,
  defined,
  factorySort,
  idEquals,
  isUuid,
  listEnvelope,
  mergedWindow,
  pageOf,
  parseSort,
  toBoolean,
} from '../admin-query';
import {
  AdminRefsService,
  CampusRef,
  UserRef,
  userRef,
} from '../admin-refs.service';

export const STORE_KINDS = ['product', 'service'] as const;
export type StoreKind = (typeof STORE_KINDS)[number];

export class ListStoresDto extends AdminListQueryDto {
  @IsOptional()
  @IsUUID()
  campusId?: string;

  @IsOptional()
  @IsIn(STORE_KINDS)
  kind?: StoreKind;

  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @IsOptional()
  @IsEnum(SubscriptionStatus)
  subscriptionStatus?: SubscriptionStatus;

  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isTrial?: boolean;

  @IsOptional()
  @IsDateString()
  expiringBefore?: string;
}

export interface StoreSubscriptionView {
  id?: string;
  status: SubscriptionStatus;
  isTrial: boolean;
  isGranted: boolean;
  plan: { id: string; name: string; type: string } | null;
  amountKobo: number;
  expiresAt: Date;
}

export interface StoreSummary {
  id: string;
  kind: StoreKind;
  name: string;
  logo: string | null;
  owner: UserRef;
  campus: CampusRef | null;
  status: 'open' | 'closed';
  subscription: StoreSubscriptionView | null;
  ratingsAverage: number | null;
  listingsCount: number;
  createdAt: Date;
}

const SORTS = ['createdAt', 'name', 'ratingsAverage'] as const;

// `allowedIds` limits a search by ID to stores another filter already allows:
// both set `id`, and a later anyOf group overwrites an earlier one's key
export const storeSearch = (
  term: string,
  allowedIds?: string[],
): Record<string, unknown>[] => {
  const text = term.trim();
  const byId = isUuid(text)
    ? allowedIds
      ? allowedIds.includes(text.toLowerCase())
        ? [{ id: In([text.toLowerCase()]) }]
        : []
      : [{ id: idEquals(text) }]
    : [];
  return [{ name: containing(text) }, ...byId];
};

// The path of GET /admin/stores/{kind}/{storeId}
export class StoreParamsDto {
  @IsIn(STORE_KINDS)
  kind!: StoreKind;

  @IsUUID()
  storeId!: string;
}

type Tagged =
  | { kind: 'product'; store: ProductStore }
  | { kind: 'service'; store: ServiceStore };

type TrialStore = Pick<
  ServiceStore,
  'id' | 'createdAt' | 'trialEndsAt' | 'trialCancelled'
>;

@Injectable()
export class AdminStoresService {
  constructor(
    private readonly productStoreService: ProductStoreService,
    private readonly serviceStoreService: ServiceStoreService,
    private readonly refs: AdminRefsService,
    @InjectRepository(ServiceStore)
    private readonly serviceStoreRepo: Repository<ServiceStore>,
    @InjectRepository(Subscription)
    private readonly subscriptionRepo: Repository<Subscription>,
    @InjectRepository(SubscriptionPlan)
    private readonly planRepo: Repository<SubscriptionPlan>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(Service)
    private readonly serviceRepo: Repository<Service>,
    @InjectRepository(ProductStore)
    private readonly productStoreRepo: Repository<ProductStore>,
    @InjectRepository(ProductCategory)
    private readonly productCategoryRepo: Repository<ProductCategory>,
    @InjectRepository(ServiceCategory)
    private readonly serviceCategoryRepo: Repository<ServiceCategory>,
    @InjectRepository(Order) private readonly orderRepo: Repository<Order>,
    @InjectRepository(Report) private readonly reportRepo: Repository<Report>,
  ) {}

  // The customer 360 for one store (getStore)
  async get(kind: StoreKind, id: string) {
    const store =
      kind === 'product'
        ? await this.productStoreRepo.findOneBy({ id })
        : await this.serviceStoreRepo.findOneBy({ id });
    if (!store) throw notFound(`No ${kind} store with that ID`);

    const [[summary], category, history, orders] = await Promise.all([
      this.summaries([{ kind, store } as Tagged]),
      store.categoryId
        ? (kind === 'product'
            ? this.productCategoryRepo
            : this.serviceCategoryRepo
          ).findOne({ where: { id: store.categoryId }, select: ['name'] })
        : null,
      kind === 'service' ? this.subscriptionHistory(id) : [],
      // Orders are for products: a service store's bookings happen in chat
      kind === 'product' ? this.orderRepo.countBy({ storeId: id }) : 0,
    ]);

    return {
      status: 'success',
      message: 'OK',
      data: {
        ...summary,
        description: store.description ?? null,
        address: store.address ?? null,
        banner: store.banner ?? null,
        category: category?.name ?? null,
        ratingsCount: store.ratingsCount ?? 0,
        closed: await this.closedOf(kind, id),
        subscriptionHistory: history,
        // Every report, decided or not, on the store, its listings, its
        // messages and its reviews
        counts: {
          orders,
          reportsAgainst: await this.reportRepo.countBy({ ownerId: id }),
        },
      },
    };
  }

  // The contract's StoreDetail.closed: who closed it, when and why. The
  // staff columns aren't selected by default (the app never gets them)
  private async closedOf(kind: StoreKind, id: string) {
    const repo =
      kind === 'product' ? this.productStoreRepo : this.serviceStoreRepo;
    const row = await (repo as Repository<ProductStore>).findOne({
      where: { id },
      select: ['id', 'closedAt', 'closedReason', 'closedById', 'closedByName'],
    });
    if (!row?.closedAt) return null;
    return {
      reason: row.closedReason ?? null,
      by: row.closedById
        ? { id: row.closedById, name: row.closedByName ?? '' }
        : null,
      at: row.closedAt,
    };
  }

  // Every plan the store has had, newest first
  private async subscriptionHistory(
    storeId: string,
  ): Promise<StoreSubscriptionView[]> {
    const rows = await this.subscriptionRepo.find({
      where: { storeId },
      order: { createdAt: 'DESC' },
    });
    const planIds = [...new Set(rows.map((row) => row.planId))];
    const plans = new Map(
      (planIds.length
        ? await this.planRepo.find({
            where: { id: In(planIds) },
            select: ['id', 'name', 'type'],
          })
        : []
      ).map((plan) => [plan.id, plan]),
    );
    const now = new Date();
    return rows.map((row) => {
      const plan = plans.get(row.planId);
      return {
        id: row.id,
        status: row.status,
        isTrial: isRunningTrial(row, now),
        isGranted: row.isGranted,
        plan: plan ? { id: plan.id, name: plan.name, type: plan.type } : null,
        amountKobo: Number(row.amount) || 0,
        expiresAt: row.expiresAt,
      };
    });
  }

  async list(dto: ListStoresDto) {
    const { page, limit } = pageOf(dto);
    const sort = parseSort(dto.sort, SORTS);

    // Only service stores have plans
    const byPlan =
      dto.subscriptionStatus !== undefined ||
      dto.isTrial !== undefined ||
      dto.expiringBefore !== undefined;

    const kinds = STORE_KINDS.filter(
      (kind) =>
        (!dto.kind || dto.kind === kind) && (!byPlan || kind === 'service'),
    );
    const merged = kinds.length > 1;
    const window = merged ? mergedWindow(page, limit) : limit;
    const query = {
      page: String(merged ? 1 : page),
      limit: String(window),
      sort: factorySort(sort.key, sort.descending),
    };
    const searchFor = (allowedIds?: string[]) =>
      dto.search?.trim() ? [storeSearch(dto.search, allowedIds)] : [];

    const results = await Promise.all(
      kinds.map(async (kind): Promise<{ count: number; rows: Tagged[] }> => {
        if (kind === 'product') {
          const result = await this.productStoreService.findAll(
            query,
            defined({ campusId: dto.campusId, userId: dto.ownerId }),
            searchFor(),
          );
          return {
            count: result.count as number,
            rows: (result.data as ProductStore[]).map((store) => ({
              kind,
              store,
            })),
          };
        }

        // The plan filter goes first, so the search's ID match, limited to
        // the same stores, is the one kept
        const planIds = byPlan ? await this.storesByPlan(dto) : undefined;
        const result = await this.serviceStoreService.findAll(
          query,
          defined({ campusId: dto.campusId, ownerId: dto.ownerId }),
          [
            ...(planIds ? [planIds.length ? [{ id: In(planIds) }] : []] : []),
            ...searchFor(planIds),
          ],
        );
        return {
          count: result.count as number,
          rows: (result.data as ServiceStore[]).map((store) => ({
            kind,
            store,
          })),
        };
      }),
    );

    const count = results.reduce((sum, result) => sum + result.count, 0);
    let rows = results.flatMap((result) => result.rows);
    if (merged) {
      rows = rows
        .sort(
          compareBy(
            ({ store }: Tagged) => store[sort.key] as Date | string | number,
            sort.descending,
            ({ store }) => store.id,
          ),
        )
        .slice((page - 1) * limit, page * limit);
    }

    return listEnvelope(await this.summaries(rows), count, page, limit);
  }

  // Summaries for one page, in the page's order
  private async summaries(rows: Tagged[]): Promise<StoreSummary[]> {
    const products: ProductStore[] = [];
    const services: ServiceStore[] = [];
    for (const row of rows) {
      if (row.kind === 'product') products.push(row.store);
      else services.push(row.store);
    }
    const [productViews, serviceViews] = await Promise.all([
      this.productSummaries(products),
      this.serviceSummaries(services),
    ]);
    const byId = new Map(
      [...productViews, ...serviceViews].map((view) => [
        `${view.kind}:${view.id}`,
        view,
      ]),
    );
    return rows.map((row) => byId.get(`${row.kind}:${row.store.id}`)!);
  }

  private async productSummaries(stores: ProductStore[]) {
    const [owners, campuses, counts] = await Promise.all([
      this.refs.users(stores.map((store) => store.userId)),
      this.refs.campuses(stores.map((store) => store.campusId)),
      this.countBy(
        this.productRepo,
        stores.map((store) => store.id),
      ),
    ]);

    return stores.map((store): StoreSummary => ({
      id: store.id,
      kind: 'product',
      name: store.name ?? '',
      logo: store.logo ?? null,
      owner: userRef(store.userId ?? '', owners),
      campus: (store.campusId && campuses.get(store.campusId)) || null,
      status: store.closedAt ? 'closed' : 'open',
      subscription: null,
      ratingsAverage: store.ratingsAverage ?? null,
      listingsCount: counts.get(store.id) ?? 0,
      createdAt: store.createdAt,
    }));
  }

  private async serviceSummaries(stores: ServiceStore[]) {
    const [owners, campuses, counts, plans] = await Promise.all([
      this.refs.users(stores.map((store) => store.ownerId)),
      this.refs.campuses(stores.map((store) => store.campusId)),
      this.countBy(
        this.serviceRepo,
        stores.map((store) => store.id),
      ),
      this.currentSubscriptions(stores),
    ]);

    return stores.map((store): StoreSummary => ({
      id: store.id,
      kind: 'service',
      name: store.name ?? '',
      logo: store.logo ?? null,
      owner: userRef(store.ownerId, owners),
      campus: (store.campusId && campuses.get(store.campusId)) || null,
      status: store.closedAt ? 'closed' : 'open',
      subscription: plans.get(store.id) ?? null,
      ratingsAverage: store.ratingsAverage ?? null,
      listingsCount: counts.get(store.id) ?? 0,
      createdAt: store.createdAt,
    }));
  }

  // Listings per store, for one page of stores
  private async countBy(
    repo: Repository<Product> | Repository<Service>,
    storeIds: string[],
  ) {
    if (!storeIds.length) return new Map<string, number>();
    const rows: { storeId: string; count: string }[] = await (
      repo as Repository<Product>
    )
      .createQueryBuilder('listing')
      .select('listing.storeId', 'storeId')
      .addSelect('COUNT(*)', 'count')
      .where('listing.storeId IN (:...storeIds)', { storeIds })
      .groupBy('listing.storeId')
      .getRawMany();
    return new Map(rows.map((row) => [row.storeId, Number(row.count)]));
  }

  // The plan a store is on now, as the app's own subscription state picks it
  // (ServiceStoreService.getSubscriptionState): while switching plans, the
  // one still running; otherwise the newest paid one, then the last plan that
  // ended. A store in its old free month, with no plan row, shows as a trial
  async currentSubscriptions(stores: TrialStore[]) {
    const result = new Map<string, StoreSubscriptionView | null>();
    if (!stores.length) return result;

    const rows = await this.subscriptionRepo.find({
      where: [
        {
          storeId: In(stores.map((store) => store.id)),
          status: In(PAID_STATUSES),
        },
        {
          storeId: In(stores.map((store) => store.id)),
          subscriptionCode: Not(IsNull()),
        },
      ],
      order: { createdAt: 'DESC' },
    });
    const planIds = [...new Set(rows.map((row) => row.planId))];
    const plans = new Map(
      (planIds.length
        ? await this.planRepo.find({
            where: { id: In(planIds) },
            select: ['id', 'name', 'type'],
          })
        : []
      ).map((plan) => [plan.id, plan]),
    );

    const now = new Date();
    for (const store of stores) {
      const own = rows.filter((row) => row.storeId === store.id);
      const paid = own.filter((row) => PAID_STATUSES.includes(row.status));
      const latest = paid[0];
      // A free plan staff gave is the plan while it lasts (admin issue #15)
      const granted = paid.find(
        (row) => row.isGranted && new Date(row.expiresAt) > now,
      );
      const running = paid.find(
        (row) =>
          row !== latest &&
          row.status === SubscriptionStatus.NON_RENEWING &&
          new Date(row.expiresAt) > now,
      );
      const current = granted ?? running ?? latest ?? own[0];

      if (current) {
        const plan = plans.get(current.planId);
        result.set(store.id, {
          id: current.id,
          status: current.status,
          isTrial: isRunningTrial(current, now),
          isGranted: current.isGranted,
          plan: plan ? { id: plan.id, name: plan.name, type: plan.type } : null,
          amountKobo: Number(current.amount) || 0,
          expiresAt: current.expiresAt,
        });
      } else if (isInFreeMonth(store, now)) {
        result.set(store.id, {
          status: SubscriptionStatus.ACTIVE,
          isTrial: true,
          isGranted: false,
          plan: null,
          amountKobo: 0,
          expiresAt: getTrialEnd(store),
        });
      } else {
        result.set(store.id, null);
      }
    }
    return result;
  }

  // Service stores whose current plan matches the filters.
  // The current plan follows the app's rules, so it's worked out here rather
  // than in SQL
  private async storesByPlan(dto: ListStoresDto) {
    const stores = await this.serviceStoreRepo.find({
      where: defined({ campusId: dto.campusId, ownerId: dto.ownerId }),
      select: ['id', 'createdAt', 'trialEndsAt', 'trialCancelled'],
    });
    const current = await this.currentSubscriptions(stores);
    const before = dto.expiringBefore ? new Date(dto.expiringBefore) : null;

    const ids = stores
      .filter((store) => {
        const plan = current.get(store.id);
        if (!plan) return false;
        if (dto.subscriptionStatus && plan.status !== dto.subscriptionStatus)
          return false;
        if (dto.isTrial !== undefined && plan.isTrial !== dto.isTrial)
          return false;
        if (before && !(new Date(plan.expiresAt) < before)) return false;
        return true;
      })
      .map((store) => store.id);

    return ids;
  }
}
