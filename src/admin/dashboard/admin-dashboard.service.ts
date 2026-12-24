import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsOptional, IsUUID } from 'class-validator';
import {
  FindOptionsWhere,
  In,
  IsNull,
  LessThan,
  MoreThanOrEqual,
  Not,
  Raw,
  Repository,
} from 'typeorm';
import { User } from 'src/auth/entities/user.entity';
import { Housing } from 'src/housing/entities/housing.entity';
import { Order } from 'src/order/entities/order.entity';
import { Product } from 'src/product/entities/product.entity';
import { Service } from 'src/service/entities/service.entity';
import {
  SupportConversation,
  SupportStatus,
} from 'src/support/entities/support-conversation.entity';
import {
  Transaction,
  TransactionDescription,
  TransactionStatus,
} from 'src/transaction/entities/transaction.entity';
import { Wallet } from 'src/wallet/entities/wallet.entity';
import { Staff, StaffRole } from '../entities/staff.entity';
import { lateAlternatives } from '../orders/admin-orders.service';
import { WalletAdjustment } from '../wallet-adjustments/wallet-adjustment.entity';
import { Report } from 'src/report/entities/report.entity';
import { AdminFlagsService } from '../flags/admin-flags.service';

export class DashboardQueryDto {
  @IsOptional()
  @IsUUID()
  campusId?: string;
}

const { SUPPORT, MODERATOR, FINANCE, SUPER_ADMIN } = StaffRole;

// Who can act on each number: the roles of the list it links to. Anyone else
// gets null for it, as the contract asks
const ACTS_ON = {
  money: [FINANCE],
  reports: [MODERATOR],
  flags: [MODERATOR],
  support: [SUPPORT],
  payouts: [FINANCE],
  approvals: [FINANCE],
  kyc: [SUPPORT, MODERATOR],
  orders: [SUPPORT, MODERATOR, FINANCE],
  reconciliation: [FINANCE],
} satisfies Record<string, StaffRole[]>;
type Area = keyof typeof ACTS_ON;

const LISTING_FEES = [
  TransactionDescription.PRODUCT_UPLOAD,
  TransactionDescription.SERVICE_UPLOAD,
  TransactionDescription.RESTOCK,
  TransactionDescription.HOUSING_UPLOAD,
];

const DAY_MS = 24 * 60 * 60 * 1000;
// Lagos is UTC+1 all year
const LAGOS_OFFSET_MS = 60 * 60 * 1000;

// Midnight today in Lagos, as an instant
export const startOfLagosDay = (now = new Date()) => {
  const lagos = new Date(now.getTime() + LAGOS_OFFSET_MS);
  return new Date(
    Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth(), lagos.getUTCDate()) -
      LAGOS_OFFSET_MS,
  );
};

// The Overview page (getDashboard): today's numbers, and what needs someone.
// "Today" is since midnight in Lagos. With campusId, everything is limited to
// that campus: users by their campus, listings and orders by the listing's,
// money and support by the user's
@Injectable()
export class AdminDashboardService {
  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(Service)
    private readonly serviceRepo: Repository<Service>,
    @InjectRepository(Housing)
    private readonly housingRepo: Repository<Housing>,
    @InjectRepository(Order) private readonly orderRepo: Repository<Order>,
    @InjectRepository(Transaction)
    private readonly transactionRepo: Repository<Transaction>,
    @InjectRepository(Wallet) private readonly walletRepo: Repository<Wallet>,
    @InjectRepository(SupportConversation)
    private readonly supportRepo: Repository<SupportConversation>,
    @InjectRepository(WalletAdjustment)
    private readonly adjustmentRepo: Repository<WalletAdjustment>,
    @InjectRepository(Report) private readonly reportRepo: Repository<Report>,
    private readonly flags: AdminFlagsService,
  ) {}

  async get(staff: Pick<Staff, 'role'>, dto: DashboardQueryDto) {
    const can = (area: Area) =>
      staff.role === SUPER_ADMIN ||
      (ACTS_ON[area] as StaffRole[]).includes(staff.role);
    // Runs the count only for a role that can act on it
    const only = <T>(area: Area, count: () => Promise<T>) =>
      can(area) ? count() : Promise.resolve(null);

    const now = new Date();
    const today = MoreThanOrEqual(startOfLagosDay(now));
    const campus = dto.campusId;

    const [
      newUsers,
      newListings,
      ordersPlaced,
      ordersCompleted,
      topUpsKobo,
      listingFeesKobo,
      withdrawalsKobo,
      openSupport,
      unassignedSupport,
      failedPayouts,
      stuckPayouts,
      kycInReview,
      lateOrders,
      payoutsAwaitingApproval,
      pendingApprovals,
      openReports,
      overdueReports,
      openFlags,
    ] = await Promise.all([
      this.userRepo.countBy({ createdAt: today, ...this.userCampus(campus) }),
      this.newListings(today, campus),
      this.orderRepo.countBy({ createdAt: today, ...this.orderCampus(campus) }),
      this.orderRepo.countBy({
        completedAt: today,
        ...this.orderCampus(campus),
      }),
      only('money', () =>
        this.sum(campus, {
          description: TransactionDescription.FUND,
          status: TransactionStatus.SUCCESS,
          createdAt: today,
        }),
      ),
      only('money', () =>
        this.sum(campus, {
          description: In(LISTING_FEES),
          status: TransactionStatus.SUCCESS,
          createdAt: today,
        }),
      ),
      // Withdrawals started today that haven't failed
      only('money', () =>
        this.sum(campus, {
          description: TransactionDescription.WITHDRAW,
          status: Not(TransactionStatus.FAILED),
          createdAt: today,
        }),
      ),
      only('support', () =>
        this.supportRepo.countBy({
          status: SupportStatus.OPEN,
          ...this.supportCampus(campus),
        }),
      ),
      only('support', () =>
        this.supportRepo.countBy({
          status: SupportStatus.OPEN,
          assigneeId: IsNull(),
          ...this.supportCampus(campus),
        }),
      ),
      // Failed in the last 7 days, so old failures drop off
      only('payouts', () =>
        this.transactionRepo.countBy({
          description: TransactionDescription.WITHDRAW,
          status: TransactionStatus.FAILED,
          createdAt: MoreThanOrEqual(new Date(now.getTime() - 7 * DAY_MS)),
          ...this.walletCampus(campus),
        }),
      ),
      only('payouts', () =>
        this.transactionRepo.countBy({
          description: TransactionDescription.WITHDRAW,
          status: TransactionStatus.PENDING,
          createdAt: LessThan(new Date(now.getTime() - DAY_MS)),
          ...this.walletCampus(campus),
        }),
      ),
      only('kyc', () =>
        this.userRepo.countBy({
          kycStatus: 'in_review',
          ...this.userCampus(campus),
        }),
      ),
      only('orders', () =>
        this.orderRepo.count({
          where: lateAlternatives(true, undefined, now).map((late) => ({
            ...late,
            ...this.orderCampus(campus),
          })),
        }),
      ),
      // Withdrawals Paystack is holding for an approval code (admin issue
      // #16). Older withdrawals have no stored status, and none of them can
      // be waiting for a code
      only('payouts', () =>
        this.transactionRepo.countBy({
          description: TransactionDescription.WITHDRAW,
          transferStatus: 'otp',
          ...this.walletCampus(campus),
        }),
      ),
      // Wallet adjustments waiting for a second Finance staff member
      only('approvals', () =>
        this.adjustmentRepo.countBy({
          status: 'pending_approval',
          ...this.supportCampus(campus),
        }),
      ),
      // Reports from users waiting for a decision, and those past their
      // deadline. A campus is the reported person's
      only('reports', () =>
        this.reportRepo.countBy({
          status: 'open',
          ...this.reportCampus(campus),
        }),
      ),
      only('reports', () =>
        this.reportRepo.countBy({
          status: 'open',
          dueAt: LessThan(now),
          ...this.reportCampus(campus),
        }),
      ),
      // Automatic flags waiting for a moderator
      only('flags', () => this.flags.countOpen(campus)),
    ]);

    // Reconciliation doesn't exist yet: 0 for the roles that will act on
    // it, null for the others
    const notYet = (area: Area) => (can(area) ? 0 : null);

    return {
      status: 'success',
      message: 'OK',
      data: {
        today: {
          newUsers,
          newListings,
          ordersPlaced,
          ordersCompleted,
          topUpsKobo,
          listingFeesKobo,
          withdrawalsKobo,
        },
        attention: {
          openReports,
          overdueReports,
          openFlags,
          unassignedSupport,
          openSupport,
          failedPayouts,
          stuckPayouts,
          payoutsAwaitingApproval,
          pendingApprovals,
          kycInReview,
          lateOrders,
          reconciliationMismatches: notYet('reconciliation'),
        },
      },
    };
  }

  private async newListings(
    today: ReturnType<typeof MoreThanOrEqual<Date>>,
    campusId?: string,
  ) {
    const where = { createdAt: today, ...(campusId ? { campusId } : {}) };
    const counts = await Promise.all([
      this.productRepo.countBy(where),
      this.serviceRepo.countBy(where),
      this.housingRepo.countBy(where),
    ]);
    return counts.reduce((sum, count) => sum + count, 0);
  }

  // Amounts are stored in kobo
  private async sum(
    campusId: string | undefined,
    where: FindOptionsWhere<Transaction>,
  ) {
    const total = await this.transactionRepo.sum('amount', {
      ...where,
      ...this.walletCampus(campusId),
    });
    return Math.round(Number(total ?? 0));
  }

  private userCampus(campusId?: string) {
    return campusId ? { campusId } : {};
  }

  // Orders have no campus: it's the product's
  private orderCampus(campusId?: string) {
    if (!campusId) return {};
    const products = this.productRepo.metadata.tableName;
    return {
      productId: Raw(
        (alias) =>
          `${alias} IN (SELECT CAST("id" AS text) FROM "${products}" WHERE "campusId" = :dashCampusId)`,
        { dashCampusId: campusId },
      ),
    };
  }

  private usersOn = () =>
    `SELECT CAST("id" AS text) FROM "${this.userRepo.metadata.tableName}" WHERE "campusId" = :dashCampusId`;

  // A transaction's campus is its wallet owner's
  private walletCampus(campusId?: string) {
    if (!campusId) return {};
    const wallets = this.walletRepo.metadata.tableName;
    return {
      walletId: Raw(
        (alias) =>
          `CAST(${alias} AS text) IN (SELECT CAST("id" AS text) FROM "${wallets}" WHERE "userId" IN (${this.usersOn()}))`,
        { dashCampusId: campusId },
      ),
    };
  }

  private reportCampus(campusId?: string) {
    if (!campusId) return {};
    return {
      againstUserId: Raw(
        (alias) => `CAST(${alias} AS text) IN (${this.usersOn()})`,
        { dashCampusId: campusId },
      ),
    };
  }

  // Support conversations and wallet adjustments: by the user's campus
  private supportCampus(campusId?: string) {
    if (!campusId) return {};
    return {
      userId: Raw((alias) => `CAST(${alias} AS text) IN (${this.usersOn()})`, {
        dashCampusId: campusId,
      }),
    };
  }
}
