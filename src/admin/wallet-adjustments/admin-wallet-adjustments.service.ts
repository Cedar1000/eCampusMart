import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { DataSource, EntityManager, Repository } from 'typeorm';
import generateReference from 'utils/generateReference';
import { User } from 'src/auth/entities/user.entity';
import { NotificationType } from 'src/notification/entities/notification.entity';
import { NotificationService } from 'src/notification/notification.service';
import { PushService } from 'src/notification/push.service';
import {
  Transaction,
  TransactionDescription,
  TransactionStatus,
  TransactionType,
} from 'src/transaction/entities/transaction.entity';
import { Wallet } from 'src/wallet/entities/wallet.entity';
import { AdminError, notFound } from '../admin-errors';
import {
  ActionReasonDto,
  AdminListQueryDto,
  defined,
  listEnvelope,
  pageOf,
  parseSort,
} from '../admin-query';
import { AdminRefsService, userRef } from '../admin-refs.service';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import {
  ADJUSTMENT_STATUSES,
  WalletAdjustment,
} from './wallet-adjustment.entity';
import type {
  AdjustmentDirection,
  AdjustmentStatus,
} from './wallet-adjustment.entity';

export class ListWalletAdjustmentsDto extends AdminListQueryDto {
  @IsOptional()
  @IsIn(ADJUSTMENT_STATUSES)
  status?: AdjustmentStatus;

  @IsOptional()
  @IsUUID()
  userId?: string;
}

export class RequestWalletAdjustmentDto extends ActionReasonDto {
  @IsUUID()
  userId!: string;

  @IsIn(['credit', 'debit'])
  direction!: AdjustmentDirection;

  // Kobo. Transaction amounts are a 32-bit integer column
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  amountKobo!: number;
}

const SORTS = ['requestedAt', 'amountKobo'] as const;
const COLUMNS = { requestedAt: 'createdAt', amountKobo: 'amount' } as const;

const PAST: Record<Exclude<AdjustmentStatus, 'pending_approval'>, string> = {
  applied: 'approved',
  rejected: 'rejected',
  cancelled: 'withdrawn',
};

// "₦4,500.00", as the contract's messages show amounts
export const nairaText = (kobo: number) =>
  `₦${(kobo / 100).toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const insufficient = (balance: number) =>
  new AdminError(
    HttpStatus.CONFLICT,
    'INSUFFICIENT_BALANCE',
    `The wallet has ${nairaText(balance)}, less than this debit`,
  );

// What the user is told once an adjustment is applied. The staff reason is
// for Finance, so it isn't shown
export const adjustmentNotice = (
  direction: AdjustmentDirection,
  amountKobo: number,
) => {
  const amount = nairaText(amountKobo);
  return direction === 'credit'
    ? {
        title: 'Money added to your wallet',
        body: `eCampusMart added ${amount} to your wallet.`,
      }
    : {
        title: 'Money taken from your wallet',
        body: `eCampusMart deducted ${amount} from your wallet. Contact support if you have questions.`,
      };
};

type Decision = 'approve' | 'reject' | 'cancel';

// Manual wallet credits and debits with two people (admin issue #17): one
// Finance staff member asks, another approves, and only then does money move.
// Each step locks the adjustment and writes its audit entry in the same
// database transaction
@Injectable()
export class AdminWalletAdjustmentsService {
  private readonly logger = new Logger('AdminWalletAdjustments');

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(WalletAdjustment)
    private readonly adjustmentRepo: Repository<WalletAdjustment>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Wallet) private readonly walletRepo: Repository<Wallet>,
    private readonly refs: AdminRefsService,
    private readonly audit: AdminAuditService,
    private readonly notifications: NotificationService,
    private readonly push: PushService,
  ) {}

  async list(dto: ListWalletAdjustmentsDto) {
    const { page, limit } = pageOf(dto);
    const sort = parseSort(dto.sort ?? '-requestedAt', SORTS);
    const [rows, count] = await this.adjustmentRepo.findAndCount({
      where: defined({ status: dto.status, userId: dto.userId }),
      order: {
        [COLUMNS[sort.key]]: sort.descending ? 'DESC' : 'ASC',
        id: sort.descending ? 'DESC' : 'ASC',
      },
      skip: (page - 1) * limit,
      take: limit,
    });
    return listEnvelope(await this.shape(rows), count, page, limit);
  }

  async get(id: string) {
    const adjustment = await this.adjustmentRepo.findOneBy({ id });
    if (!adjustment) throw notFound('No wallet adjustment with that ID');
    const [data] = await this.shape([adjustment]);
    return { status: 'success', message: 'OK', data };
  }

  // Nothing moves yet. A debit already larger than the balance is refused
  // here; the balance is checked again on approval
  async request(dto: RequestWalletAdjustmentDto, actor: AuditActor) {
    const user = await this.userRepo.findOne({
      where: { id: dto.userId },
      select: ['id'],
    });
    if (!user) throw notFound('No user with that ID');
    if (dto.direction === 'debit') {
      const balance = await this.balanceOf(dto.userId);
      if (balance < dto.amountKobo) throw insufficient(balance);
    }

    const { id, auditLogId } = await this.dataSource.transaction(
      async (manager) => {
        const saved = await manager.save(
          manager.create(WalletAdjustment, {
            userId: dto.userId,
            direction: dto.direction,
            amount: dto.amountKobo,
            reason: dto.reason,
            status: 'pending_approval',
            requestedById: actor.staff.id,
            requestedByName: actor.staff.name.slice(0, 120),
          }),
        );
        const auditLogId = await this.audit.record(
          actor,
          {
            action: 'wallet_adjustment.request',
            target: {
              type: 'wallet_adjustment',
              id: saved.id,
              label: this.label(saved),
            },
            reason: dto.reason,
            before: null,
            after: {
              status: 'pending_approval',
              userId: dto.userId,
              direction: dto.direction,
              amountKobo: dto.amountKobo,
            },
          },
          manager,
        );
        return { id: saved.id, auditLogId };
      },
    );
    return this.answer(id, auditLogId, 'Waiting for approval');
  }

  // Someone other than the requester applies it: the wallet changes and a
  // wallet transaction is written, in one database transaction
  async approve(id: string, reason: string, actor: AuditActor) {
    const result = await this.dataSource.transaction(async (manager) => {
      const adjustment = await this.pending(manager, id, 'approve', actor);
      const amount = Number(adjustment.amount);

      let wallet = await manager.findOne(Wallet, {
        where: { userId: adjustment.userId },
        lock: { mode: 'pessimistic_write' },
      });
      const before = wallet ? Number(wallet.balance) : 0;
      if (adjustment.direction === 'debit' && before < amount) {
        throw insufficient(before);
      }
      // Every user gets a wallet at sign-up; one missing is made for a credit
      wallet ??= manager.create(Wallet, {
        userId: adjustment.userId,
        balance: 0,
      });
      const after =
        adjustment.direction === 'credit' ? before + amount : before - amount;
      wallet.balance = after;
      wallet = await manager.save(wallet);

      const now = new Date();
      const transaction = await manager.save(
        manager.create(Transaction, {
          walletId: wallet.id,
          amount,
          beforeBalance: before,
          afterBalance: after,
          type:
            adjustment.direction === 'credit'
              ? TransactionType.CREDIT
              : TransactionType.DEBIT,
          status: TransactionStatus.SUCCESS,
          reference: generateReference(),
          description: TransactionDescription.ADJUSTMENT,
          currency: wallet.currency ?? 'NGN',
          expiresAt: now,
          counterpartyName: 'eCampusMart',
          relatedAdjustmentId: adjustment.id,
        }),
      );

      await this.decide(manager, adjustment, 'applied', reason, actor, now, {
        transactionId: transaction.id,
      });
      const auditLogId = await this.audit.record(
        actor,
        {
          action: 'wallet_adjustment.approve',
          target: {
            type: 'wallet_adjustment',
            id,
            label: this.label(adjustment),
          },
          reason,
          before: { status: 'pending_approval', walletBalanceKobo: before },
          after: {
            status: 'applied',
            walletBalanceKobo: after,
            transactionId: transaction.id,
          },
        },
        manager,
      );
      return {
        auditLogId,
        userId: adjustment.userId,
        direction: adjustment.direction,
        amount,
        reference: transaction.reference,
      };
    });

    await this.tellUser(result);
    return this.answer(
      id,
      result.auditLogId,
      `Approved; ${nairaText(result.amount)} ${
        result.direction === 'credit' ? 'added to' : 'taken from'
      } the wallet`,
    );
  }

  async reject(id: string, reason: string, actor: AuditActor) {
    return this.close(id, reason, actor, 'reject');
  }

  // Only the requester withdraws their own request
  async cancel(id: string, reason: string, actor: AuditActor) {
    return this.close(id, reason, actor, 'cancel');
  }

  private async close(
    id: string,
    reason: string,
    actor: AuditActor,
    decision: 'reject' | 'cancel',
  ) {
    const status = decision === 'reject' ? 'rejected' : 'cancelled';
    const auditLogId = await this.dataSource.transaction(async (manager) => {
      const adjustment = await this.pending(manager, id, decision, actor);
      await this.decide(manager, adjustment, status, reason, actor, new Date());
      return this.audit.record(
        actor,
        {
          action: `wallet_adjustment.${decision}`,
          target: {
            type: 'wallet_adjustment',
            id,
            label: this.label(adjustment),
          },
          reason,
          before: { status: 'pending_approval' },
          after: { status },
        },
        manager,
      );
    });
    return this.answer(
      id,
      auditLogId,
      decision === 'reject' ? 'Rejected; nothing moved' : 'Withdrawn',
    );
  }

  // Locks the adjustment and checks it can still be decided, and by whom:
  // the requester can only withdraw it, everyone else only approve or reject
  private async pending(
    manager: EntityManager,
    id: string,
    decision: Decision,
    actor: AuditActor,
  ) {
    const adjustment = await manager.findOne(WalletAdjustment, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!adjustment) throw notFound('No wallet adjustment with that ID');
    if (adjustment.status !== 'pending_approval') {
      throw new AdminError(
        HttpStatus.CONFLICT,
        'ALREADY_DECIDED',
        `This adjustment was already ${PAST[adjustment.status]}`,
      );
    }
    const own = adjustment.requestedById === actor.staff.id;
    if (decision === 'cancel' && !own) {
      throw new AdminError(
        HttpStatus.FORBIDDEN,
        'ROLE_FORBIDDEN',
        'Only the person who asked for this adjustment can withdraw it',
      );
    }
    if (decision !== 'cancel' && own) {
      throw new AdminError(
        HttpStatus.FORBIDDEN,
        'SELF_APPROVAL_FORBIDDEN',
        decision === 'approve'
          ? 'You asked for this adjustment, so someone else has to approve it'
          : 'You asked for this adjustment; withdraw it instead of rejecting it',
      );
    }
    return adjustment;
  }

  private async decide(
    manager: EntityManager,
    adjustment: WalletAdjustment,
    status: Exclude<AdjustmentStatus, 'pending_approval'>,
    reason: string,
    actor: AuditActor,
    at: Date,
    extra: Partial<WalletAdjustment> = {},
  ) {
    await manager.update(
      WalletAdjustment,
      { id: adjustment.id },
      {
        status,
        decidedById: actor.staff.id,
        decidedByName: actor.staff.name.slice(0, 120),
        decidedAt: at,
        decisionReason: reason,
        ...extra,
      },
    );
  }

  private async balanceOf(userId: string) {
    const wallet = await this.walletRepo.findOne({
      where: { userId },
      select: ['id', 'balance'],
    });
    return wallet ? Number(wallet.balance) : 0;
  }

  // "Credit ₦2,500.00", for the audit log's target
  private label(adjustment: Pick<WalletAdjustment, 'direction' | 'amount'>) {
    const verb = adjustment.direction === 'credit' ? 'Credit' : 'Debit';
    return `${verb} ${nairaText(Number(adjustment.amount))}`;
  }

  // Saved in their notifications and pushed. Never fails the approval
  private async tellUser(applied: {
    userId: string;
    direction: AdjustmentDirection;
    amount: number;
    reference: string;
  }) {
    const notice = adjustmentNotice(applied.direction, applied.amount);
    const data = {
      reference: applied.reference,
      amount: applied.amount / 100,
      direction: applied.direction,
    };
    try {
      await this.notifications.create({
        userId: applied.userId,
        type: NotificationType.WALLET_ADJUSTED,
        ...notice,
        data,
      });
      await this.push.send([applied.userId], {
        ...notice,
        data: { type: 'wallet-adjusted', ...data },
      });
    } catch (error) {
      this.logger.error(
        `Telling user ${applied.userId} about wallet adjustment ${applied.reference} failed`,
        error as Error,
      );
    }
  }

  private async shape(rows: WalletAdjustment[]) {
    const users = await this.refs.users(rows.map((row) => row.userId));
    return rows.map((row) => ({
      id: row.id,
      user: userRef(row.userId, users),
      direction: row.direction,
      amountKobo: Number(row.amount),
      reason: row.reason,
      status: row.status,
      requestedBy: { id: row.requestedById, name: row.requestedByName },
      requestedAt: row.createdAt,
      decidedBy: row.decidedById
        ? { id: row.decidedById, name: row.decidedByName ?? '' }
        : null,
      decidedAt: row.decidedAt,
      decisionReason: row.decisionReason,
      transactionId: row.transactionId,
    }));
  }

  private async answer(id: string, auditLogId: string, message: string) {
    const { data } = await this.get(id);
    return { status: 'success', message, auditLogId, data };
  }
}
