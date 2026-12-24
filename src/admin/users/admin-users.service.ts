import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { Raw, Repository } from 'typeorm';
import { User } from 'src/auth/entities/user.entity';
import { Housing } from 'src/housing/entities/housing.entity';
import { Order } from 'src/order/entities/order.entity';
import { OrderStatus } from 'src/order/enums/order-status.enum';
import { Product } from 'src/product/entities/product.entity';
import { Service } from 'src/service/entities/service.entity';
import { SupportConversation } from 'src/support/entities/support-conversation.entity';
import { Wallet } from 'src/wallet/entities/wallet.entity';
import { Report } from 'src/report/entities/report.entity';
import { UserWarning } from './user-warning.entity';
import { AdminFlagsService } from '../flags/admin-flags.service';
import { SuspensionService } from 'src/suspension/suspension.service';
import type { UserSuspension } from 'src/suspension/user-suspension.entity';
import { notFound } from '../admin-errors';
import { AdminStoresService } from '../stores/admin-stores.service';
import * as factory from 'utils/handlerFactory';
import {
  AdminListQueryDto,
  containing,
  defined,
  factorySort,
  idEquals,
  isUuid,
  listEnvelope,
  pageOf,
  parseSort,
} from '../admin-query';
import { AdminRefsService, CampusRef, fullName } from '../admin-refs.service';

export const ACCOUNT_STATUSES = ['active', 'suspended', 'banned'] as const;
export const KYC_STATUSES = [
  'unverified',
  'in_review',
  'verified',
  'declined',
] as const;

export class ListUsersDto extends AdminListQueryDto {
  @IsOptional()
  @IsUUID()
  campusId?: string;

  @IsOptional()
  @IsIn(ACCOUNT_STATUSES)
  accountStatus?: (typeof ACCOUNT_STATUSES)[number];

  @IsOptional()
  @IsIn(KYC_STATUSES)
  kycStatus?: (typeof KYC_STATUSES)[number];
}

export interface UserSummary {
  id: string;
  name: string;
  email: string;
  phoneNumber: string | null;
  photo: string | null;
  campus: CampusRef | null;
  accountStatus: (typeof ACCOUNT_STATUSES)[number];
  kycStatus: (typeof KYC_STATUSES)[number];
  createdAt: Date;
  lastLoggedIn: Date | null;
}

const SORTS = ['createdAt', 'lastLoggedIn', 'email'] as const;

// What staff may see of a user. Never the password, NIN, OTPs or tokens
export const USER_SUMMARY_FIELDS = [
  'id',
  'accountStatus',
  'firstName',
  'lastName',
  'email',
  'phoneNumber',
  'countryCode',
  'photo',
  'campusId',
  'kycStatus',
  'createdAt',
  'lastLoggedIn',
].join(',');

// Name, email, phone (with or without the country code or a leading 0) or ID
// TypeORM gives Raw the column as `User.firstName` and quotes it later, so
// the second column's name is swapped in with or without quotes
export const userSearch = (term: string): Record<string, unknown>[] => {
  const text = term.trim();
  const pattern = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
  const alternatives: Record<string, unknown>[] = [
    { firstName: containing(text) },
    { lastName: containing(text) },
    { email: containing(text) },
    {
      firstName: Raw(
        (alias) =>
          `CONCAT(${alias}, ' ', ${alias.replace(/firstName("?)$/, 'lastName$1')}) ILIKE :userName`,
        { userName: pattern },
      ),
    },
  ];

  const digits = text.replace(/[\s()-]/g, '');
  if (/^\+?\d{4,}$/.test(digits)) {
    const local = digits.replace(/^\+/, '').replace(/^0/, '');
    alternatives.push(
      { phoneNumber: containing(digits.replace(/^\+/, '')) },
      { phoneNumber: containing(local) },
      {
        phoneNumber: Raw(
          (alias) =>
            `CONCAT(${alias.replace(/phoneNumber("?)$/, 'countryCode$1')}, ${alias}) LIKE :userPhone`,
          { userPhone: `%${digits}%` },
        ),
      },
    );
  }

  if (isUuid(text)) alternatives.push({ id: idEquals(text) });
  return alternatives;
};

// The app's /auth/users hides other people's email and phone, so staff read
// the table through the same handlerFactory.getAll, with their own fields
@Injectable()
export class AdminUsersService {
  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Wallet) private readonly walletRepo: Repository<Wallet>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(Service)
    private readonly serviceRepo: Repository<Service>,
    @InjectRepository(Housing)
    private readonly housingRepo: Repository<Housing>,
    @InjectRepository(Order) private readonly orderRepo: Repository<Order>,
    @InjectRepository(Report) private readonly reportRepo: Repository<Report>,
    @InjectRepository(UserWarning)
    private readonly warningRepo: Repository<UserWarning>,
    @InjectRepository(SupportConversation)
    private readonly supportRepo: Repository<SupportConversation>,
    private readonly refs: AdminRefsService,
    private readonly stores: AdminStoresService,
    private readonly suspensions: SuspensionService,
    private readonly flags: AdminFlagsService,
  ) {}

  async list(dto: ListUsersDto) {
    const { page, limit } = pageOf(dto);
    const sort = parseSort(dto.sort, SORTS);
    const anyOf: Record<string, unknown>[][] = [];

    if (dto.search?.trim()) anyOf.push(userSearch(dto.search));

    const result = await factory.getAll(
      this.userRepo,
      {
        page: String(page),
        limit: String(limit),
        sort: factorySort(sort.key, sort.descending),
        fields: USER_SUMMARY_FIELDS,
      },
      defined({
        campusId: dto.campusId,
        kycStatus: dto.kycStatus,
        accountStatus: dto.accountStatus,
      }),
      anyOf,
    );

    const users = result.data as User[];
    const campuses = await this.refs.campuses(users.map((u) => u.campusId));

    return listEnvelope(
      users.map((user) => toUserSummary(user, campuses)),
      result.count as number,
      page,
      limit,
    );
  }

  // The customer 360 (getUser). Orders, transactions and listings themselves
  // are paged on their own lists with ?userId=
  async get(id: string) {
    const user = await this.userRepo
      .createQueryBuilder('user')
      .select(USER_SUMMARY_FIELDS.split(',').map((f) => `user.${f}`))
      .addSelect([
        'user.bio',
        'user.emailVerified',
        'user.ratingsAverage',
        'user.ratingsCount',
        'user.isOnline',
        'user.ninLastDigits',
        'user.kycVerifiedAt',
        'user.transactionPinHash',
        'user.transactionPinAttempts',
        'user.transactionPinLockedUntil',
      ])
      .where('user.id = :id', { id })
      .getOne();
    if (!user) throw notFound('No user with that ID');

    const [campuses, wallet, stores, counts, suspension] = await Promise.all([
      this.refs.campuses([user.campusId]),
      this.walletRepo.findOneBy({ userId: id }),
      this.stores.list({ ownerId: id, limit: 100 }),
      this.counts(id),
      this.suspensions.current(id),
    ]);

    return {
      status: 'success',
      message: 'OK',
      data: {
        ...toUserSummary(user, campuses),
        bio: user.bio ?? null,
        emailVerified: !!user.emailVerified,
        ratingsAverage: user.ratingsCount
          ? (user.ratingsAverage ?? null)
          : null,
        ratingsCount: user.ratingsCount ?? 0,
        // Only the last digits, never the NIN
        ninLastDigits: user.ninLastDigits ?? null,
        kycVerifiedAt: user.kycVerifiedAt ?? null,
        isOnline: !!user.isOnline,
        wallet: wallet && {
          id: wallet.id,
          // Stored in kobo, like transaction amounts
          balanceKobo: Math.round(Number(wallet.balance)),
          currency: wallet.currency,
          isActive: wallet.isActive,
        },
        // Whether a PIN is set, never the PIN or its hash
        transactionPin: {
          isSet: !!user.transactionPinHash,
          failedAttempts: user.transactionPinAttempts ?? 0,
          lockedUntil: user.transactionPinLockedUntil ?? null,
        },
        suspension: suspension && toSuspensionView(suspension),
        stores: stores.data,
        counts,
        openFlags: await this.flags.openFor(id),
      },
    };
  }

  private async counts(userId: string) {
    const [
      products,
      services,
      housing,
      ordersAsBuyer,
      ordersAsSeller,
      cancelledOrders,
      supportConversations,
      reportsAgainst,
      reportsMade,
      warnings,
    ] = await Promise.all([
      this.productRepo.countBy({ userId }),
      this.serviceRepo.countBy({ ownerId: userId }),
      this.housingRepo.countBy({ userId }),
      this.orderRepo.countBy({ buyerId: userId }),
      this.orderRepo.countBy({ sellerId: userId }),
      this.orderRepo.count({
        where: [
          { buyerId: userId, status: OrderStatus.CANCELLED },
          { sellerId: userId, status: OrderStatus.CANCELLED },
        ],
      }),
      this.supportRepo.countBy({ userId }),
      // Every report, decided or not: against them or one of their stores
      this.reportRepo.countBy({ againstUserId: userId }),
      this.reportRepo.countBy({ reporterId: userId }),
      this.warningRepo.countBy({ userId }),
    ]);

    return {
      listings: products + services + housing,
      ordersAsBuyer,
      ordersAsSeller,
      cancelledOrders,
      reportsAgainst,
      reportsMade,
      warnings,
      // Notes arrive with their own issue
      supportConversations,
      notes: 0,
    };
  }
}

// The contract's UserDetail.suspension: the current suspension or ban
export const toSuspensionView = (row: UserSuspension) => ({
  kind: row.kind,
  reason: row.reason,
  messageToUser: row.messageToUser,
  by: { id: row.staffId, name: row.staffName },
  at: row.createdAt,
  until: row.until,
});

export const toUserSummary = (
  user: User,
  campuses: Map<string, CampusRef>,
): UserSummary => ({
  id: user.id,
  name: fullName(user),
  email: user.email,
  phoneNumber: user.phoneNumber
    ? `${user.countryCode ?? ''}${user.phoneNumber}`
    : null,
  photo: user.photo ?? null,
  campus: (user.campusId && campuses.get(user.campusId)) || null,
  accountStatus: user.accountStatus ?? 'active',
  kycStatus: user.kycStatus ?? 'unverified',
  createdAt: user.createdAt,
  lastLoggedIn: user.lastLoggedIn ?? null,
});
