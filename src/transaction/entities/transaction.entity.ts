import { BaseEntity } from 'src/common/base.entity';
import { Column, Entity, Index, ManyToOne } from 'typeorm';

import { Wallet } from 'src/wallet/entities/wallet.entity';

export enum TransactionType {
  CREDIT = 'credit',
  DEBIT = 'debit',
}

export enum TransactionStatus {
  PENDING = 'pending',
  SUCCESS = 'success',
  FAILED = 'failed',
}

export enum TransactionDescription {
  FUND = 'fund',
  WITHDRAW = 'withdraw',
  TRANSFER = 'transfer',
  PRODUCT_UPLOAD = 'product-upload',
  RESTOCK = 'restock',
  HOUSING_UPLOAD = 'housing-upload',
  STORE_SUBSCRIPTION = 'store-subscription',
  // The service listing fee, when a super-admin sets one (admin issue #24)
  SERVICE_UPLOAD = 'service-upload',
  // A manual credit or debit by eCampusMart staff (admin issue #17)
  ADJUSTMENT = 'adjustment',
}

@Entity()
export class Transaction extends BaseEntity {
  @Column()
  walletId: string;

  @Column()
  amount: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    nullable: true,
  })
  beforeBalance?: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    nullable: true,
  })
  afterBalance?: number;

  @Column({ type: 'enum', enum: TransactionType })
  type: TransactionType;

  @Column({
    type: 'enum',
    enum: TransactionStatus,
  })
  status: TransactionStatus;

  @Column()
  @Index({ unique: true })
  reference: string;

  @Column({
    type: 'enum',
    enum: TransactionDescription,
    default: TransactionDescription.FUND,
  })
  description: TransactionDescription;

  @Column({ default: 'NGN' })
  currency: string;

  @ManyToOne(() => Wallet, (wallet) => wallet.transactions, {
    onDelete: 'CASCADE',
  })
  wallet: Wallet;

  @Column()
  expiresAt: Date;

  @Column({ nullable: true, type: 'varchar' })
  counterpartyId?: string | null;

  @Column({ nullable: true, type: 'varchar' })
  counterpartyName?: string | null;

  @Column({ nullable: true, select: false, type: 'varchar' })
  transferCode?: string | null;

  // Withdrawals only: Paystack's status for the latest payout attempt, and
  // that attempt's reference (the transaction's own for the first attempt;
  // admin issue #16). Null on older withdrawals and on everything else
  @Column({ nullable: true, type: 'varchar' })
  transferStatus?: 'otp' | 'pending' | 'success' | 'failed' | 'reversed' | null;

  @Index()
  @Column({ nullable: true, type: 'varchar' })
  payoutReference?: string | null;

  // Adjustments only: the wallet adjustment that made this transaction
  @Column({ nullable: true, type: 'uuid' })
  relatedAdjustmentId?: string | null;
}
