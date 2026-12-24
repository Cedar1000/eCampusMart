import {
  BadGatewayException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { AxiosError } from 'axios';
import { IsString, Matches } from 'class-validator';
import { DataSource, EntityManager } from 'typeorm';
import generateReference from 'utils/generateReference';
import {
  finalizePaystackTransfer,
  getPaystackTransfer,
  initiatePaystackTransfer,
} from 'utils/paystack';
import { PushService } from 'src/notification/push.service';
import {
  Transaction,
  TransactionDescription,
  TransactionStatus,
} from 'src/transaction/entities/transaction.entity';
import { Wallet } from 'src/wallet/entities/wallet.entity';
import {
  PayoutAttempt,
  TransferStatus,
} from 'src/wallet/entities/payout-attempt.entity';
import { recordTransferStatus, toTransferStatus } from 'src/wallet/payouts';
import { AdminError, notFound } from '../admin-errors';
import { ActionReasonDto, validationFailed } from '../admin-query';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import {
  AdminTransactionsService,
  transferStatusOf,
} from './admin-transactions.service';

export class ApprovePayoutDto extends ActionReasonDto {
  @IsString()
  @Matches(/^[0-9]{4,8}$/, { message: 'otp must be 4 to 8 digits' })
  otp!: string;
}

const invalidState = (message: string) =>
  new AdminError(HttpStatus.CONFLICT, 'INVALID_STATE', message);

const notRetryable = (message: string) =>
  new AdminError(HttpStatus.CONFLICT, 'PAYOUT_NOT_RETRYABLE', message);

const naira = (kobo: number) => `₦${(kobo / 100).toLocaleString('en-NG')}`;

type Withdrawal = Transaction & {
  latestReference: string;
  transferStatus: TransferStatus;
};

// Approve, retry and mark failed a withdrawal's payout (admin issue #16).
// Paystack is always asked before money moves here; the wallet changes and
// the audit entry are in one transaction
@Injectable()
export class AdminPayoutsService {
  private readonly logger = new Logger('AdminPayouts');

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AdminAuditService,
    private readonly transactions: AdminTransactionsService,
    private readonly push: PushService,
  ) {}

  // Sends the code Paystack gave the eCampusMart account owner. Paystack's
  // answer is usually pending; the final result comes by webhook
  async approve(id: string, dto: ApprovePayoutDto, actor: AuditActor) {
    const withdrawal = await this.find(id);
    if (withdrawal.transferStatus !== 'otp') {
      throw invalidState("This withdrawal isn't waiting for an approval code");
    }
    const code = await this.transferCodeOf(withdrawal);
    if (!code) {
      throw invalidState(
        "Paystack hasn't given this withdrawal a transfer code yet",
      );
    }

    let transfer: Record<string, unknown>;
    try {
      transfer = await finalizePaystackTransfer(code, dto.otp);
    } catch (error) {
      const message = (error as AxiosError<{ message?: string }>).response?.data
        ?.message;
      // Paystack's words, for the dialog ("Invalid OTP" and the like)
      throw validationFailed(message || 'Paystack refused the code');
    }
    const after = toTransferStatus(transfer.status) ?? 'pending';

    const auditLogId = await this.dataSource.transaction(async (manager) => {
      await recordTransferStatus(manager, withdrawal.latestReference, after);
      return this.audit.record(
        actor,
        {
          action: 'transaction.approve_payout',
          target: { type: 'transaction', id, label: withdrawal.reference },
          reason: dto.reason,
          before: { transferStatus: 'otp' },
          after: { transferStatus: after },
        },
        manager,
      );
    });
    return this.answer(id, auditLogId, `Approved; Paystack says ${after}`);
  }

  // A pending withdrawal Paystack never reported back on. Paystack is asked
  // first: paid means it can't be failed; failed or reversed is refunded as
  // Paystack says; still pending or unknown is failed here and refunded
  async markFailed(id: string, reason: string, actor: AuditActor) {
    const withdrawal = await this.find(id);
    if (
      withdrawal.status !== TransactionStatus.PENDING ||
      withdrawal.transferStatus !== 'pending'
    ) {
      throw invalidState(
        'Only a withdrawal still pending with Paystack can be marked failed',
      );
    }

    const paystack = await this.paystackStatus(withdrawal.latestReference);
    if (paystack === 'success') {
      await this.dataSource.transaction((manager) =>
        recordTransferStatus(manager, withdrawal.latestReference, 'success'),
      );
      throw invalidState(
        "Paystack says this withdrawal reached the bank, so it can't be marked failed",
      );
    }
    const after: TransferStatus =
      paystack === 'reversed' ? 'reversed' : 'failed';
    const message =
      paystack === 'failed' || paystack === 'reversed'
        ? `Paystack reported it ${paystack}`
        : `Marked failed by ${actor.staff.name.slice(0, 80)}: Paystack never reported back`;

    const { auditLogId, userId } = await this.dataSource.transaction(
      async (manager) => {
        const { transaction, wallet } = await this.lock(manager, id);
        if (transaction.status !== TransactionStatus.PENDING) {
          throw invalidState(
            'This withdrawal changed while you were looking at it; refresh',
          );
        }
        const before = Number(wallet.balance);
        wallet.balance = before + Number(transaction.amount);
        transaction.status = TransactionStatus.FAILED;
        // The debit is given back, so overall this withdrawal moved nothing
        transaction.beforeBalance = wallet.balance;
        transaction.afterBalance = wallet.balance;
        await manager.save([wallet, transaction]);
        await recordTransferStatus(manager, withdrawal.latestReference, after, {
          message,
        });
        await manager.update(
          PayoutAttempt,
          { reference: withdrawal.latestReference },
          {
            staffId: actor.staff.id,
            staffName: actor.staff.name.slice(0, 120),
          },
        );

        const auditLogId = await this.audit.record(
          actor,
          {
            action: 'transaction.mark_payout_failed',
            target: { type: 'transaction', id, label: transaction.reference },
            reason,
            before: {
              status: 'pending',
              transferStatus: 'pending',
              walletBalanceKobo: before,
              paystack,
            },
            after: {
              status: 'failed',
              transferStatus: after,
              walletBalanceKobo: Number(wallet.balance),
            },
          },
          manager,
        );
        return { auditLogId, userId: wallet.userId };
      },
    );

    await this.tellUser(userId, withdrawal, after === 'reversed');
    return this.answer(
      id,
      auditLogId,
      `Marked failed; ${naira(Number(withdrawal.amount))} is back in the wallet`,
    );
  }

  // Sends a failed or reversed withdrawal to Paystack again, to the same bank
  // account. Its money went back to the wallet when it failed, so it's taken
  // again first; the user is never paid without being charged
  async retry(id: string, reason: string, actor: AuditActor) {
    const withdrawal = await this.find(id);
    if (
      withdrawal.status !== TransactionStatus.FAILED ||
      !['failed', 'reversed'].includes(withdrawal.transferStatus)
    ) {
      throw notRetryable(
        withdrawal.transferStatus === 'success'
          ? "This withdrawal already reached the bank, so it can't be retried"
          : "Paystack hasn't finished the last attempt, so this withdrawal can't be retried yet",
      );
    }
    const recipient = await this.recipientOf(withdrawal);
    if (!recipient) {
      throw invalidState(
        "Couldn't tell which bank account this withdrawal went to, so it can't be retried",
      );
    }

    const reference = generateReference();
    const amount = Number(withdrawal.amount);

    const auditLogId = await this.dataSource.transaction(async (manager) => {
      const { transaction, wallet } = await this.lock(manager, id);
      if (transaction.status !== TransactionStatus.FAILED) {
        throw notRetryable(
          'This withdrawal changed while you were looking at it; refresh',
        );
      }
      const before = Number(wallet.balance);
      if (before < amount) {
        throw invalidState(
          `The wallet has ${naira(before)}, less than the ${naira(amount)} to send again`,
        );
      }
      wallet.balance = before - amount;
      transaction.status = TransactionStatus.PENDING;
      transaction.beforeBalance = before;
      transaction.afterBalance = wallet.balance;
      transaction.payoutReference = reference;
      transaction.transferStatus = 'pending';
      await manager.save([wallet, transaction]);
      await manager.save(
        manager.create(PayoutAttempt, {
          transactionId: id,
          reference,
          recipientCode: recipient,
          transferStatus: 'pending',
          staffId: actor.staff.id,
          staffName: actor.staff.name.slice(0, 120),
        }),
      );

      return this.audit.record(
        actor,
        {
          action: 'transaction.retry_payout',
          target: { type: 'transaction', id, label: transaction.reference },
          reason,
          before: {
            status: 'failed',
            transferStatus: withdrawal.transferStatus,
            walletBalanceKobo: before,
          },
          after: {
            status: 'pending',
            transferStatus: 'pending',
            walletBalanceKobo: Number(wallet.balance),
            attemptReference: reference,
          },
        },
        manager,
      );
    });

    // After the commit: the money is taken, now ask Paystack to send it
    const outcome = await this.send(id, reference, amount, recipient);
    return this.answer(id, auditLogId, outcome);
  }

  private async send(
    id: string,
    reference: string,
    amount: number,
    recipient: string,
  ) {
    try {
      const transfer = await initiatePaystackTransfer({
        amount,
        recipient,
        reference,
        reason: 'eCampusMart wallet withdrawal (retry)',
      });
      const status = toTransferStatus(transfer.status) ?? 'pending';
      if (status === 'failed' || status === 'reversed') {
        await this.giveBack(id, reference, 'Paystack refused the retry');
        return 'Paystack refused the retry, so the money is back in the wallet';
      }
      await this.dataSource.transaction((manager) =>
        recordTransferStatus(manager, reference, status, {
          transferCode:
            typeof transfer.transfer_code === 'string' && transfer.transfer_code
              ? transfer.transfer_code
              : undefined,
        }),
      );
      return status === 'otp'
        ? 'Sent again; Paystack is waiting for an approval code'
        : 'Sent to Paystack again';
    } catch (error) {
      const code = (error as AxiosError).response?.status;
      if (code && code < 500) {
        const message = (error as AxiosError<{ message?: string }>).response
          ?.data?.message;
        await this.giveBack(
          id,
          reference,
          message || 'Paystack refused the retry',
        );
        return `Paystack refused the retry (${message || 'no reason given'}), so the money is back in the wallet`;
      }
      // A timeout or 5xx may still have been accepted: look it up by reference
      // and leave it pending if Paystack can't say
      const status = await this.paystackStatus(reference);
      if (status === 'failed' || status === 'reversed') {
        await this.giveBack(id, reference, `Paystack reported it ${status}`);
        return 'Paystack refused the retry, so the money is back in the wallet';
      }
      this.logger.warn(
        `Retry ${reference} of withdrawal ${id}: Paystack didn't answer clearly; left pending`,
      );
      return 'Sent again; waiting for Paystack to confirm';
    }
  }

  // Undoes a retry Paystack refused: the money goes back to the wallet
  private async giveBack(id: string, reference: string, message: string) {
    await this.dataSource.transaction(async (manager) => {
      const { transaction, wallet } = await this.lock(manager, id);
      if (
        transaction.status !== TransactionStatus.PENDING ||
        transaction.payoutReference !== reference
      )
        return;
      wallet.balance = Number(wallet.balance) + Number(transaction.amount);
      transaction.status = TransactionStatus.FAILED;
      transaction.beforeBalance = wallet.balance;
      transaction.afterBalance = wallet.balance;
      await manager.save([wallet, transaction]);
      await recordTransferStatus(manager, reference, 'failed', { message });
    });
  }

  // Paystack's word on a transfer, or null when it doesn't know it. Throws 502
  // when Paystack can't be reached, so nothing changes on a guess
  private async paystackStatus(
    reference: string,
  ): Promise<TransferStatus | null> {
    try {
      return toTransferStatus((await getPaystackTransfer(reference)).status);
    } catch (error) {
      if ((error as AxiosError).response?.status === 404) return null;
      throw new BadGatewayException(
        "Couldn't check this withdrawal with Paystack, so nothing changed. Try again",
      );
    }
  }

  // The bank account: the last attempt's recipient, or Paystack's record of it
  private async recipientOf(withdrawal: Withdrawal) {
    const attempt = await this.dataSource.manager.findOne(PayoutAttempt, {
      where: { reference: withdrawal.latestReference },
    });
    if (attempt?.recipientCode) return attempt.recipientCode;
    try {
      const transfer = await getPaystackTransfer(withdrawal.latestReference);
      const recipient = transfer.recipient as
        { recipient_code?: string } | string | undefined;
      return typeof recipient === 'string'
        ? recipient
        : (recipient?.recipient_code ?? null);
    } catch {
      return null;
    }
  }

  private async transferCodeOf(withdrawal: Withdrawal) {
    const attempt = await this.dataSource.manager.findOne(PayoutAttempt, {
      where: { reference: withdrawal.latestReference },
    });
    return attempt?.transferCode ?? withdrawal.transferCode ?? null;
  }

  private async find(id: string): Promise<Withdrawal> {
    const transaction = await this.dataSource.manager
      .getRepository(Transaction)
      .createQueryBuilder('transaction')
      .addSelect('transaction.transferCode')
      .where('transaction.id = :id', { id })
      .getOne();
    if (!transaction) throw notFound('No transaction with that ID');
    if (transaction.description !== TransactionDescription.WITHDRAW) {
      throw invalidState("This transaction isn't a withdrawal");
    }
    return {
      ...transaction,
      latestReference: transaction.payoutReference ?? transaction.reference,
      transferStatus: (transaction.transferStatus ??
        transferStatusOf(transaction)) as TransferStatus,
    };
  }

  private async lock(manager: EntityManager, id: string) {
    const transaction = await manager.findOneOrFail(Transaction, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    const wallet = await manager.findOneOrFail(Wallet, {
      where: { id: transaction.walletId },
      lock: { mode: 'pessimistic_write' },
    });
    return { transaction, wallet };
  }

  private async tellUser(
    userId: string,
    withdrawal: Withdrawal,
    reversed: boolean,
  ) {
    const amount = Number(withdrawal.amount) / 100;
    try {
      await this.push.send([userId], {
        title: 'Withdrawal failed',
        body: `${naira(Number(withdrawal.amount))} couldn't be sent to your bank, so it's back in your wallet`,
        data: {
          type: 'wallet-withdrawal-failed',
          reference: withdrawal.reference,
          amount,
          reversed,
        },
      });
    } catch (error) {
      this.logger.error(
        `Telling user ${userId} about withdrawal ${withdrawal.id} failed`,
        error as Error,
      );
    }
  }

  private async answer(id: string, auditLogId: string, message: string) {
    const { data } = await this.transactions.get(id);
    return { status: 'success', message, auditLogId, data };
  }
}
