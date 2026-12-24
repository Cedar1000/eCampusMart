import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { notFound } from '../admin-errors';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { In, IsNull, Repository } from 'typeorm';
import { PayoutAttempt } from 'src/wallet/entities/payout-attempt.entity';
import { BankAccount } from 'src/bank-account/entities/bank-account.entity';
import {
  Transaction,
  TransactionDescription,
  TransactionStatus,
  TransactionType,
} from 'src/transaction/entities/transaction.entity';
import { TransactionService } from 'src/transaction/transaction.service';
import {
  AdminDateRangeQueryDto,
  containing,
  createdBetween,
  defined,
  factorySort,
  idEquals,
  isUuid,
  listEnvelope,
  pageOf,
  parseSort,
} from '../admin-query';
import { AdminRefsService, UserRef, userRef } from '../admin-refs.service';

// The contract's values. "adjustment" is for staff wallet adjustments (admin
// issue #17), which don't exist yet
export const TRANSACTION_DESCRIPTIONS = [
  ...Object.values(TransactionDescription),
  'adjustment',
] as const;
export const TRANSFER_STATUSES = [
  'otp',
  'pending',
  'success',
  'failed',
  'reversed',
] as const;
type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export class ListTransactionsDto extends AdminDateRangeQueryDto {
  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsIn(Object.values(TransactionType))
  type?: TransactionType;

  @IsOptional()
  @IsIn(TRANSACTION_DESCRIPTIONS)
  description?: string;

  @IsOptional()
  @IsIn(Object.values(TransactionStatus))
  status?: TransactionStatus;

  @IsOptional()
  @IsIn(TRANSFER_STATUSES)
  transferStatus?: TransferStatus;
}

export interface TransactionSummary {
  id: string;
  reference: string;
  user: UserRef;
  type: TransactionType;
  description: string;
  status: TransactionStatus;
  transferStatus: TransferStatus | null;
  amountKobo: number;
  counterpartyName: string | null;
  createdAt: Date;
}

const SORTS = ['createdAt', 'amountKobo'] as const;
const COLUMNS = { createdAt: 'createdAt', amountKobo: 'amount' } as const;

// Paystack's transfer status is stored on withdrawals made since admin issue
// #16 (transferStatus). Older ones have none, so theirs is read from the
// transaction: the money leaves the wallet when the transfer starts (pending)
// and comes back if it fails or is reversed (failed)
const TRANSFER_FROM_STATUS: Record<TransactionStatus, TransferStatus> = {
  [TransactionStatus.PENDING]: 'pending',
  [TransactionStatus.SUCCESS]: 'success',
  [TransactionStatus.FAILED]: 'failed',
};
const STATUS_FROM_TRANSFER: Partial<Record<TransferStatus, TransactionStatus>> =
  {
    pending: TransactionStatus.PENDING,
    success: TransactionStatus.SUCCESS,
    failed: TransactionStatus.FAILED,
  };

export const transferStatusOf = (
  transaction: Pick<Transaction, 'description' | 'status' | 'transferStatus'>,
): TransferStatus | null =>
  transaction.description === TransactionDescription.WITHDRAW
    ? (transaction.transferStatus ?? TRANSFER_FROM_STATUS[transaction.status])
    : null;

export const transactionSearch = (term: string): Record<string, unknown>[] => {
  const text = term.trim();
  return [
    { reference: containing(text) },
    ...(isUuid(text) ? [{ id: idEquals(text) }] : []),
  ];
};

@Injectable()
export class AdminTransactionsService {
  constructor(
    private readonly transactionService: TransactionService,
    private readonly refs: AdminRefsService,
    @InjectRepository(Transaction)
    private readonly transactionRepo: Repository<Transaction>,
    @InjectRepository(BankAccount)
    private readonly bankAccountRepo: Repository<BankAccount>,
    @InjectRepository(PayoutAttempt)
    private readonly attemptRepo: Repository<PayoutAttempt>,
  ) {}

  // The customer 360 for one transaction (getTransaction)
  async get(id: string) {
    const transaction = await this.transactionRepo
      .createQueryBuilder('transaction')
      .addSelect('transaction.transferCode')
      .where('transaction.id = :id', { id })
      .getOne();
    if (!transaction) throw notFound('No transaction with that ID');

    const withdrawal =
      transaction.description === TransactionDescription.WITHDRAW;
    const [[summary], bankAccount] = await Promise.all([
      this.summaries([transaction]),
      withdrawal ? this.bankAccountOf(transaction) : null,
    ]);
    const kobo = (value: number | null | undefined) =>
      value === null || value === undefined ? null : Math.round(Number(value));

    return {
      status: 'success',
      message: 'OK',
      data: {
        ...summary,
        walletId: transaction.walletId,
        currency: transaction.currency,
        // Wallet balances and amounts are stored in kobo
        beforeBalanceKobo: kobo(transaction.beforeBalance),
        afterBalanceKobo: kobo(transaction.afterBalance),
        counterpartyId: transaction.counterpartyId ?? null,
        // The latest attempt's
        transferCode: transaction.transferCode ?? null,
        paystackDashboardUrl: null,
        bankAccount,
        payoutAttempts: withdrawal ? await this.attemptsOf(transaction) : [],
        // Wallet adjustments arrive with admin issue #17
        relatedAdjustmentId: null,
      },
    };
  }

  // Every time the withdrawal was sent to Paystack, oldest first: the user's
  // own, then any staff retries. Withdrawals from before attempts were stored
  // show one attempt, from the transaction itself
  private async attemptsOf(transaction: Transaction) {
    const attempts = await this.attemptRepo.find({
      where: { transactionId: transaction.id },
      order: { createdAt: 'ASC' },
    });
    if (!attempts.length) {
      return [
        {
          at: transaction.createdAt,
          transferStatus: transferStatusOf(transaction),
          message: null,
        },
      ];
    }
    return attempts.map((attempt) => ({
      at: attempt.createdAt,
      transferStatus: attempt.transferStatus,
      message: attempt.message,
      ...(attempt.staffId
        ? { staff: { id: attempt.staffId, name: attempt.staffName ?? '' } }
        : {}),
    }));
  }

  // A withdrawal doesn't store which bank account it went to, only the
  // account name. It's shown when exactly one of the wallet's accounts has
  // that name, so a guess is never shown as fact
  private async bankAccountOf(transaction: Transaction) {
    if (!transaction.counterpartyName) return null;
    const accounts = await this.bankAccountRepo.find({
      where: {
        walletId: transaction.walletId,
        accountName: transaction.counterpartyName,
      },
      select: ['bankName', 'accountNumber', 'accountName'],
      take: 2,
    });
    if (accounts.length !== 1) return null;
    const [account] = accounts;
    return {
      bankName: account.bankName,
      accountNumberLast4: account.accountNumber.slice(-4),
      accountName: account.accountName,
    };
  }

  async list(dto: ListTransactionsDto) {
    const { page, limit } = pageOf(dto);
    const sort = parseSort(dto.sort, SORTS);
    const anyOf: Record<string, unknown>[][] = [];

    let description = dto.description;
    let status = dto.status;
    let impossible = description === 'adjustment';

    if (dto.transferStatus) {
      if (
        description &&
        description !== String(TransactionDescription.WITHDRAW)
      ) {
        impossible = true;
      }
      description = TransactionDescription.WITHDRAW;
      // The stored status, or for older withdrawals the one their own status
      // implies. A status filter applies to both
      const fromTransfer = STATUS_FROM_TRANSFER[dto.transferStatus];
      anyOf.push([
        { transferStatus: dto.transferStatus, ...(status ? { status } : {}) },
        ...(fromTransfer && (!status || status === fromTransfer)
          ? [{ transferStatus: IsNull(), status: fromTransfer }]
          : []),
      ]);
      status = undefined;
    }

    // Transactions belong to a wallet, and a wallet to a user
    let walletIds: string[] | undefined;
    if (dto.userId) {
      walletIds = await this.refs.walletIdsOf(dto.userId);
      if (!walletIds.length) impossible = true;
    }

    if (impossible) anyOf.push([]);
    if (dto.search?.trim()) anyOf.push(transactionSearch(dto.search));

    const result = await this.transactionService.findAll(
      {
        page: String(page),
        limit: String(limit),
        sort: factorySort(COLUMNS[sort.key], sort.descending),
      },
      defined({
        walletId: walletIds?.length ? In(walletIds) : undefined,
        type: dto.type,
        description: impossible ? undefined : description,
        status: impossible ? undefined : status,
        createdAt: createdBetween(dto.from, dto.to),
      }),
      anyOf,
    );

    return listEnvelope(
      await this.summaries(result.data as Transaction[]),
      result.count as number,
      page,
      limit,
    );
  }

  async summaries(transactions: Transaction[]): Promise<TransactionSummary[]> {
    const owners = await this.refs.walletOwners(
      transactions.map((transaction) => transaction.walletId),
    );
    const users = await this.refs.users([...owners.values()]);

    return transactions.map((transaction) => ({
      id: transaction.id,
      reference: transaction.reference,
      user: userRef(owners.get(transaction.walletId) ?? '', users),
      type: transaction.type,
      description: transaction.description,
      status: transaction.status,
      transferStatus: transferStatusOf(transaction),
      amountKobo: Number(transaction.amount),
      counterpartyName: transaction.counterpartyName ?? null,
      createdAt: transaction.createdAt,
    }));
  }
}
