import { EntityManager } from 'typeorm';
import { Transaction } from 'src/transaction/entities/transaction.entity';
import {
  PayoutAttempt,
  TransferStatus,
} from './entities/payout-attempt.entity';

// Paystack's transfer statuses, as the admin contract's TransferStatus
export const toTransferStatus = (value: unknown): TransferStatus | null => {
  const status = typeof value === 'string' ? value.toLowerCase() : '';
  if (status === 'otp') return 'otp';
  if (status === 'success') return 'success';
  if (status === 'reversed') return 'reversed';
  if (['failed', 'rejected', 'abandoned', 'blocked'].includes(status)) {
    return 'failed';
  }
  if (['pending', 'received', 'processing', 'queued'].includes(status)) {
    return 'pending';
  }
  return null;
};

// Saves Paystack's status on the attempt with this reference, and on its
// withdrawal when it's the latest attempt. Older withdrawals have no attempt
// rows and no payoutReference: their own reference is the attempt
export const recordTransferStatus = async (
  manager: EntityManager,
  reference: string,
  transferStatus: TransferStatus,
  extra: { transferCode?: string; message?: string | null } = {},
) => {
  await manager.update(
    PayoutAttempt,
    { reference },
    {
      transferStatus,
      ...(extra.transferCode ? { transferCode: extra.transferCode } : {}),
      ...(extra.message !== undefined ? { message: extra.message } : {}),
    },
  );
  await manager
    .createQueryBuilder()
    .update(Transaction)
    .set({
      transferStatus,
      ...(extra.transferCode ? { transferCode: extra.transferCode } : {}),
    })
    .where(
      '"payoutReference" = :reference OR (reference = :reference AND "payoutReference" IS NULL)',
      { reference },
    )
    .execute();
};
