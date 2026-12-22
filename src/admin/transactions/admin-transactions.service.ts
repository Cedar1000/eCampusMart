import { Injectable } from '@nestjs/common';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { In } from 'typeorm';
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
  ) {}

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
