import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';

// Paystack's status for a withdrawal's bank transfer
export type TransferStatus =
  'otp' | 'pending' | 'success' | 'failed' | 'reversed';

// One time a withdrawal was sent to Paystack: the user's own, then any retries
// staff make (admin issue #16). Each has its own Paystack reference
@Entity('payout_attempt')
export class PayoutAttempt extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  transactionId: string;

  @Index({ unique: true })
  @Column()
  reference: string;

  @Column({ type: 'varchar', nullable: true })
  transferCode: string | null;

  // Paystack's recipient (the bank account), so a retry goes to the same one
  @Column({ type: 'varchar', nullable: true })
  recipientCode: string | null;

  @Column({ type: 'varchar', default: 'pending' })
  transferStatus: TransferStatus;

  // Why it failed, or what staff noted
  @Column({ type: 'text', nullable: true })
  message: string | null;

  // Null for the user's own withdrawal
  @Column({ type: 'uuid', nullable: true })
  staffId: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  staffName: string | null;
}
