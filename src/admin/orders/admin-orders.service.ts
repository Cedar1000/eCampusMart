import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsUUID } from 'class-validator';
import {
  In,
  IsNull,
  LessThan,
  MoreThanOrEqual,
  Not,
  Or,
  Raw,
  Repository,
} from 'typeorm';
import { Order } from 'src/order/entities/order.entity';
import { OrderStatus } from 'src/order/enums/order-status.enum';
import { Product } from 'src/product/entities/product.entity';
import * as factory from 'utils/handlerFactory';
import {
  AdminDateRangeQueryDto,
  createdBetween,
  defined,
  factorySort,
  idEquals,
  isUuid,
  listEnvelope,
  pageOf,
  parseSort,
  toBoolean,
} from '../admin-query';
import {
  AdminRefsService,
  CampusRef,
  PartyRef,
  partyRef,
  UserRef,
  userParty,
  userRef,
} from '../admin-refs.service';

export class ListOrdersDto extends AdminDateRangeQueryDto {
  @IsOptional()
  @IsUUID()
  campusId?: string;

  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;

  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  late?: boolean;

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsUUID()
  storeId?: string;
}

export interface OrderSummary {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  buyer: UserRef;
  seller: PartyRef;
  listing: { id: string; title: string };
  quantity: number;
  amountKobo: number;
  isLate: boolean;
  campus: CampusRef | null;
  createdAt: Date;
}

const SORTS = ['createdAt', 'amountKobo'] as const;
const COLUMNS = { createdAt: 'createdAt', amountKobo: 'amount' } as const;

// Orders have no number of their own: it's the start of the ID, so staff can
// read it out and search for it ("ECM-3F6C2A8E")
export const orderNumber = (id: string) =>
  `ECM-${id.slice(0, 8).toUpperCase()}`;

// An order number, the start of an order ID (at least 6 characters), or a
// full ID. Anything else matches no order
export const orderSearch = (term: string): Record<string, unknown>[] => {
  const text = term.trim();
  if (isUuid(text)) return [{ id: idEquals(text) }];

  const prefix = text.replace(/^ECM-/i, '').toLowerCase();
  if (/^[0-9a-f]{6,8}$/.test(prefix)) {
    return [
      {
        id: Raw((alias) => `CAST(${alias} AS text) LIKE :orderPrefix`, {
          orderPrefix: `${prefix}%`,
        }),
      },
    ];
  }
  return [];
};

// Accepted orders past expiresAt, and pending orders past acceptBy
export const isLate = (order: Order, now = new Date()) =>
  (order.status === OrderStatus.ACCEPTED &&
    !!order.expiresAt &&
    new Date(order.expiresAt) < now) ||
  (order.status === OrderStatus.PENDING &&
    !!order.acceptBy &&
    new Date(order.acceptBy) < now);

const OPEN = [OrderStatus.PENDING, OrderStatus.ACCEPTED];

// The `late` filter as alternatives, each with its own status. A status
// filter is applied to them here: an alternative's status would overwrite it
export const lateAlternatives = (
  late: boolean,
  status: OrderStatus | undefined,
  now = new Date(),
): Record<string, unknown>[] => {
  const notYet = Or(MoreThanOrEqual(now), IsNull());
  const alternatives: { status: OrderStatus | 'closed'; where: object }[] = late
    ? [
        {
          status: OrderStatus.ACCEPTED,
          where: { expiresAt: LessThan(now) },
        },
        { status: OrderStatus.PENDING, where: { acceptBy: LessThan(now) } },
      ]
    : [
        { status: 'closed', where: {} },
        { status: OrderStatus.ACCEPTED, where: { expiresAt: notYet } },
        { status: OrderStatus.PENDING, where: { acceptBy: notYet } },
      ];

  return alternatives.flatMap((alternative): Record<string, unknown>[] => {
    if (alternative.status === 'closed') {
      if (status) {
        return OPEN.includes(status) ? [] : [{ status }];
      }
      return [{ status: Not(In(OPEN)) }];
    }
    if (status && status !== alternative.status) return [];
    return [{ ...alternative.where, status: alternative.status }];
  });
};

// The app's order lists only show the caller's own orders, so staff read the
// table through the same handlerFactory.getAll, unscoped
@Injectable()
export class AdminOrdersService {
  constructor(
    @InjectRepository(Order) private readonly orderRepo: Repository<Order>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    private readonly refs: AdminRefsService,
  ) {}

  async list(dto: ListOrdersDto) {
    const { page, limit } = pageOf(dto);
    const sort = parseSort(dto.sort, SORTS);
    const anyOf: Record<string, unknown>[][] = [];

    if (dto.late !== undefined) {
      anyOf.push(lateAlternatives(dto.late, dto.status));
    }
    if (dto.userId) {
      anyOf.push([{ buyerId: dto.userId }, { sellerId: dto.userId }]);
    }
    if (dto.search?.trim()) anyOf.push(orderSearch(dto.search));

    const products = this.productRepo.metadata.tableName;
    const result = await factory.getAll(
      this.orderRepo,
      {
        page: String(page),
        limit: String(limit),
        sort: factorySort(COLUMNS[sort.key], sort.descending),
      },
      defined({
        status: dto.late === undefined ? dto.status : undefined,
        storeId: dto.storeId,
        createdAt: createdBetween(dto.from, dto.to),
        // Orders have no campus of their own: it's the product's
        productId: dto.campusId
          ? Raw(
              (alias) =>
                `${alias} IN (SELECT CAST("id" AS text) FROM "${products}" WHERE "campusId" = :orderCampusId)`,
              { orderCampusId: dto.campusId },
            )
          : undefined,
      }),
      anyOf,
    );

    return listEnvelope(
      await this.summaries(result.data as Order[]),
      result.count as number,
      page,
      limit,
    );
  }

  async summaries(orders: Order[]): Promise<OrderSummary[]> {
    const [users, stores, products] = await Promise.all([
      this.refs.users(
        orders.flatMap((order) => [
          order.buyerId,
          ...(order.isStoreOrder && order.storeId ? [] : [order.sellerId]),
        ]),
      ),
      this.refs.productStores(
        orders.filter((o) => o.isStoreOrder).map((o) => o.storeId),
      ),
      this.refs.products(orders.map((order) => order.productId)),
    ]);
    const campuses = await this.refs.campuses(
      [...products.values()].map((product) => product.campusId),
    );

    const now = new Date();
    return orders.map((order) => {
      const product = products.get(order.productId);
      return {
        id: order.id,
        orderNumber: orderNumber(order.id),
        status: order.status,
        buyer: userRef(order.buyerId, users),
        seller:
          order.isStoreOrder && order.storeId
            ? partyRef('product-store', order.storeId, stores)
            : userParty(order.sellerId, users),
        listing: { id: order.productId, title: product?.name ?? '' },
        quantity: order.quantity,
        amountKobo: Number(order.amount),
        isLate: isLate(order, now),
        campus: (product?.campusId && campuses.get(product.campusId)) || null,
        createdAt: order.createdAt,
      };
    });
  }
}
