import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';

export const ADJUSTMENT_STATUSES = [
  'pending_approval',
  'applied',
  'rejected',
  'cancelled',
] as const;
export type AdjustmentStatus = (typeof ADJUSTMENT_STATUSES)[number];
export type AdjustmentDirection = 'credit' | 'debit';

// A manual credit or debit to a user's wallet, asked for by one Finance staff
// member and approved by another (admin issue #17). Nothing moves until it's
// approved; then the wallet transaction it made is transactionId.
// createdAt is when it was asked for (the contract's requestedAt). Staff names
// are copied in, so the record still reads right after a staff member changes
@Entity('wallet_adjustment')
export class WalletAdjustment extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar' })
  direction: AdjustmentDirection;

  // In kobo, like wallet balances and transaction amounts
  @Column({ type: 'int' })
  amount: number;

  @Column({ type: 'text' })
  reason: string;

  @Index()
  @Column({ type: 'varchar', default: 'pending_approval' })
  status: AdjustmentStatus;

  @Column({ type: 'uuid' })
  requestedById: string;

  @Column({ type: 'varchar' })
  requestedByName: string;

  @Column({ type: 'uuid', nullable: true })
  decidedById: string | null;

  @Column({ type: 'varchar', nullable: true })
  decidedByName: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  decisionReason: string | null;

  @Column({ type: 'uuid', nullable: true })
  transactionId: string | null;
}
