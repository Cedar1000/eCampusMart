import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  Transaction,
  TransactionDescription,
  TransactionStatus,
} from 'src/transaction/entities/transaction.entity';
import { Wallet } from 'src/wallet/entities/wallet.entity';
import { DataSource, EntityManager } from 'typeorm';
import { PushService } from 'src/notification/push.service';
import {
  NotificationService,
  formatNaira,
} from 'src/notification/notification.service';
import { NotificationType } from 'src/notification/entities/notification.entity';
import { asString, PaystackEventData } from './webhook.utils';
import { User } from 'src/auth/entities/user.entity';
import { walletFundedEmail } from 'src/emails';
import { paymentMethodLabel } from 'src/emails/format';
import { sendTemplate } from 'utils/sendEmail';
import { PayoutAttempt } from 'src/wallet/entities/payout-attempt.entity';
import { recordTransferStatus } from 'src/wallet/payouts';

// A failed top-up can still be paid later on the same reference (e.g. after it expired)
const UNPAID_STATUSES = [TransactionStatus.PENDING, TransactionStatus.FAILED];

/**
 * Settles wallet top-ups. The webhook and GET /payments/verify both go through here,
 * often for the same payment at the same time, so every change is a conditional
 * UPDATE: only the one that actually changes the row credits the wallet.
 */
@Injectable()
export class WalletWebhookService {
  private readonly logger = new Logger('WalletWebhook');

  constructor(
    private readonly dataSource: DataSource,

    private readonly pushService: PushService,

    private readonly notificationService: NotificationService,
  ) {}

  async handle(event: string, data: PaystackEventData) {
    const reference = asString(data.reference);

    if (!reference) {
      throw new BadRequestException('Missing transaction reference');
    }

    if (event === 'charge.success') {
      await this.markTransactionSuccessful(reference, data);
    }

    if (event === 'charge.failed') {
      await this.markTransactionFailed(reference);
    }

    if (
      event === 'transfer.success' ||
      event === 'transfer.failed' ||
      event === 'transfer.reversed'
    ) {
      await this.settleWithdrawal(reference, event);
    }
  }

  private async settleWithdrawal(
    reference: string,
    event: 'transfer.success' | 'transfer.failed' | 'transfer.reversed',
  ) {
    const completed = await this.dataSource.transaction(async (manager) => {
      // A retry by staff has its own reference (admin issue #16), so the
      // withdrawal is found by its own reference or its latest attempt's
      const transaction = await manager.findOne(Transaction, {
        where: [
          { reference, description: TransactionDescription.WITHDRAW },
          {
            payoutReference: reference,
            description: TransactionDescription.WITHDRAW,
          },
        ],
        lock: { mode: 'pessimistic_write' },
      });
      if (!transaction) {
        // An earlier attempt of a retried withdrawal: noted, but money only
        // moves for the latest attempt
        await this.noteOlderAttempt(manager, reference, event);
        return null;
      }

      const transferStatus =
        event === 'transfer.success'
          ? 'success'
          : event === 'transfer.reversed'
            ? 'reversed'
            : 'failed';
      await recordTransferStatus(manager, reference, transferStatus);
      // The row below is saved again, so it must carry the new status too
      transaction.transferStatus = transferStatus;

      if (transaction.status === TransactionStatus.FAILED) {
        // The money was already returned to the wallet (staff marked it
        // failed, or an earlier failure), yet Paystack says it reached the
        // bank: the user has it twice. Finance recovers it by hand
        if (event === 'transfer.success') {
          this.logger.error(
            `Withdrawal ${transaction.id} (${reference}) was paid by Paystack after its money was returned to the wallet: recover ${Number(transaction.amount) / 100} naira from the user`,
          );
        }
        return null;
      }

      if (
        event === 'transfer.success' &&
        transaction.status === TransactionStatus.PENDING
      ) {
        transaction.status = TransactionStatus.SUCCESS;
        await manager.save(transaction);
        const wallet = await manager.findOne(Wallet, {
          where: { id: transaction.walletId },
        });
        if (!wallet) throw new BadRequestException('Wallet not found');
        return {
          succeeded: true,
          userId: wallet.userId,
          amount: Number(transaction.amount),
        };
      }
      if (
        event === 'transfer.failed' &&
        transaction.status !== TransactionStatus.PENDING
      ) {
        return null;
      }
      if (
        event === 'transfer.reversed' &&
        transaction.status !== TransactionStatus.PENDING &&
        transaction.status !== TransactionStatus.SUCCESS
      ) {
        return null;
      }

      const wallet = await manager.findOne(Wallet, {
        where: { id: transaction.walletId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!wallet) throw new BadRequestException('Wallet not found');
      wallet.balance = Number(wallet.balance) + Number(transaction.amount);
      // The debit is given back, so overall this withdrawal moved nothing
      transaction.beforeBalance = wallet.balance;
      transaction.afterBalance = wallet.balance;
      transaction.status = TransactionStatus.FAILED;
      await manager.save([wallet, transaction]);
      return {
        succeeded: false,
        userId: wallet.userId,
        amount: Number(transaction.amount),
      };
    });

    if (!completed) return;

    const amount = completed.amount / 100;
    const naira = `₦${amount.toLocaleString('en-NG')}`;

    // The final outcome of a payout that wasn't settled when it started
    await this.pushService.send(
      [completed.userId],
      completed.succeeded
        ? {
            title: 'Withdrawal successful',
            body: `${naira} was sent to your bank account`,
            data: { type: 'wallet-withdrawal-success', reference, amount },
          }
        : {
            title: 'Withdrawal failed',
            body: `${naira} couldn't be sent to your bank, so it's back in your wallet`,
            data: {
              type: 'wallet-withdrawal-failed',
              reference,
              amount,
              reversed: event === 'transfer.reversed',
            },
          },
    );
  }

  // Paystack's outcome for an attempt that isn't the withdrawal's latest. A
  // success here means the user was paid by an attempt staff then retried
  private async noteOlderAttempt(
    manager: EntityManager,
    reference: string,
    event: 'transfer.success' | 'transfer.failed' | 'transfer.reversed',
  ) {
    const attempt = await manager.findOne(PayoutAttempt, {
      where: { reference },
    });
    if (!attempt) return;
    await manager.update(
      PayoutAttempt,
      { reference },
      {
        transferStatus:
          event === 'transfer.success'
            ? 'success'
            : event === 'transfer.reversed'
              ? 'reversed'
              : 'failed',
      },
    );
    if (event === 'transfer.success') {
      this.logger.error(
        `An earlier payout attempt (${reference}) of withdrawal ${attempt.transactionId} was paid by Paystack after a retry: check the user wasn't paid twice`,
      );
    }
  }

  // Credits the wallet once, and only if Paystack took the amount and currency we expect
  private async markTransactionSuccessful(
    reference: string,
    data: PaystackEventData,
  ) {
    const credited = await this.dataSource.transaction(async (manager) => {
      const transaction = await manager.findOne(Transaction, {
        where: { reference },
      });

      // Thrown so the webhook job retries, in case the row isn't committed yet
      if (!transaction) {
        throw new BadRequestException('Transaction not found');
      }

      if (transaction.status === TransactionStatus.SUCCESS) return null;

      if (!this.isPaidInFull(transaction, data)) return null;

      const marked = await manager
        .createQueryBuilder()
        .update(Transaction)
        .set({ status: TransactionStatus.SUCCESS })
        .where('reference = :reference AND status IN (:...unpaid)', {
          reference,
          unpaid: UNPAID_STATUSES,
        })
        .execute();

      // Someone else settled it between the read and the update
      if (!marked.affected) return null;

      const { userId, balance } = await this.creditWallet(manager, transaction);
      return { userId, balance, amount: Number(transaction.amount) };
    });

    // After the commit, and only by the call that credited it, so it's sent once
    if (credited) {
      const naira = credited.amount / 100;

      await this.notificationService.create({
        userId: credited.userId,
        type: NotificationType.WALLET_FUNDED,
        title: 'Wallet funded',
        body: `Paystack confirmed your ${formatNaira(credited.amount)} top-up. It's ready to spend.`,
        data: { reference, amount: naira },
      });

      await this.pushService.send([credited.userId], {
        title: 'Wallet funded',
        body: `₦${naira.toLocaleString('en-NG')} was added to your wallet`,
        data: { type: 'wallet-funded', reference, amount: naira },
      });

      this.sendFundedEmail({ ...credited, reference, data });
    }
  }

  // The receipt, in the background: a failed email mustn't fail the webhook,
  // which Paystack would then retry
  private sendFundedEmail({
    userId,
    amount,
    balance,
    reference,
    data,
  }: {
    userId: string;
    amount: number;
    balance: number;
    reference: string;
    data: PaystackEventData;
  }) {
    Promise.resolve()
      .then(async () => {
        const user = await this.dataSource.getRepository(User).findOne({
          where: { id: userId },
          select: ['id', 'email', 'firstName'],
        });
        if (!user?.email) return;

        const paidAt = new Date(asString(data.paid_at) || Date.now());

        await sendTemplate(
          user.email,
          'Your wallet has been funded',
          walletFundedEmail({
            firstName: user.firstName,
            amount,
            balance,
            reference,
            method: paymentMethodLabel(asString(data.channel)),
            paidAt: Number.isNaN(paidAt.getTime()) ? new Date() : paidAt,
          }),
        );
      })
      .catch((error) => console.error('Wallet funded email failed', error));
  }

  // Returns the wallet owner's id and the new balance (kobo)
  private async creditWallet(manager: EntityManager, transaction: Transaction) {
    const amount = Number(transaction.amount);

    const result = await manager
      .createQueryBuilder()
      .update(Wallet)
      .set({ balance: () => 'balance + :amount' })
      .where('id = :walletId', { walletId: transaction.walletId })
      .setParameters({ amount })
      .returning(['balance', 'userId'])
      .execute();

    const [wallet] = result.raw as { balance: string; userId: string }[];

    if (!wallet) throw new BadRequestException('Wallet not found');

    // The balances stored at checkout are guesses; record the real ones
    const afterBalance = Number(wallet.balance);

    await manager.update(Transaction, transaction.id, {
      beforeBalance: afterBalance - amount,
      afterBalance,
    });

    return { userId: wallet.userId, balance: afterBalance };
  }

  // Paystack amounts are in kobo, like ours
  private isPaidInFull(transaction: Transaction, data: PaystackEventData) {
    const paidAmount = Number(data.amount);
    const paidCurrency = asString(data.currency).toUpperCase();

    const matches =
      paidAmount === Number(transaction.amount) &&
      paidCurrency === transaction.currency.toUpperCase();

    if (!matches) {
      console.error('Top-up not credited: payment does not match', {
        reference: transaction.reference,
        expected: {
          amount: transaction.amount,
          currency: transaction.currency,
        },
        paid: { amount: data.amount, currency: data.currency },
      });
    }

    return matches;
  }

  private async markTransactionFailed(reference: string) {
    await this.dataSource
      .createQueryBuilder()
      .update(Transaction)
      // Nothing was credited, so the balance didn't move
      .set({
        status: TransactionStatus.FAILED,
        afterBalance: () => '"beforeBalance"',
      })
      .where('reference = :reference AND status = :pending', {
        reference,
        pending: TransactionStatus.PENDING,
      })
      .execute();
  }
}
