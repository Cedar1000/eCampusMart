import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { notFound } from '../admin-errors';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { In, Repository } from 'typeorm';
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

// Paystack's transfer status isn't stored yet, so a withdrawal's is read from
// the transaction: the money leaves the wallet when the transfer starts
// (pending), and comes back if it fails or is reversed (failed). "otp" and
// "reversed" can't be told apart from those yet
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
  transaction: Pick<Transaction, 'description' | 'status'>,
) =>
  transaction.description === TransactionDescription.WITHDRAW
    ? TRANSFER_FROM_STATUS[transaction.status]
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
        transferCode: transaction.transferCode ?? null,
        paystackDashboardUrl: null,
        bankAccount,
        // Only the transfer that was started is stored, not each try, so a
        // withdrawal shows one attempt with its current status
        payoutAttempts: withdrawal
          ? [
              {
                at: transaction.createdAt,
                transferStatus: transferStatusOf(transaction),
                message: null,
              },
            ]
          : [],
        // Wallet adjustments arrive with admin issue #17
        relatedAdjustmentId: null,
      },
    };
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
      const fromTransfer = STATUS_FROM_TRANSFER[dto.transferStatus];
      if (
        !fromTransfer ||
        (description &&
          description !== String(TransactionDescription.WITHDRAW)) ||
        (status && status !== fromTransfer)
      ) {
        impossible = true;
      }
      description = TransactionDescription.WITHDRAW;
      status = fromTransfer;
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
