import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { isAxiosError } from 'axios';
import { DataSource, LessThan } from 'typeorm';

import { syncStoreVisibility } from 'src/service-store/store-visibility';
import { fetchPaystackSubscription } from 'utils/paystack';
import { Subscription } from './entities/subscription.entity';
import { SubscriptionStatus } from './enums/subscription-status.enum';

// How long after its end an active plan waits for Paystack's renewal events
// before the sweep asks Paystack itself
export const RENEWAL_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Ends paid plans whose period is over:
 * - Plans set not to renew (cancelled by the seller, or switched away from).
 *   Paystack has already stopped billing them, and may send nothing more.
 * - Active plans a day past their end that no renewal or failure event
 *   reached. Paystack is asked first: if it renewed the plan (its webhook
 *   was lost), the plan's end moves on to Paystack's next payment date;
 *   if the payment is being retried, the plan is paused like a failed renewal;
 *   otherwise it's expired.
 * Either way the store leaves Explore unless it has another plan.
 */
@Injectable()
export class SubscriptionExpirySweep {
  private readonly logger = new Logger(SubscriptionExpirySweep.name);

  constructor(private readonly dataSource: DataSource) {}

  @Cron(CronExpression.EVERY_HOUR)
  async sweep(now = new Date()) {
    try {
      await this.expireNonRenewing(now);
      await this.settleOverdue(now);
    } catch (error) {
      this.logger.error('Subscription expiry sweep failed', error as Error);
    }
  }

  private async expireNonRenewing(now: Date) {
    const ended = await this.dataSource.manager.find(Subscription, {
      where: {
        status: SubscriptionStatus.NON_RENEWING,
        expiresAt: LessThan(now),
      },
      select: ['id', 'storeId'],
    });

    for (const { id, storeId } of ended) {
      await this.setStatus(
        id,
        storeId,
        SubscriptionStatus.NON_RENEWING,
        SubscriptionStatus.EXPIRED,
      );
    }

    if (ended.length) this.logger.log(`Expired ${ended.length} plans`);
  }

  private async settleOverdue(now: Date) {
    const overdue = await this.dataSource.manager.find(Subscription, {
      where: {
        status: SubscriptionStatus.ACTIVE,
        expiresAt: LessThan(new Date(now.getTime() - RENEWAL_GRACE_MS)),
      },
      select: ['id', 'storeId', 'subscriptionCode'],
    });

    for (const { id, storeId, subscriptionCode } of overdue) {
      try {
        const answer = await this.askPaystack(subscriptionCode, now);

        if (answer.renewedUntil) {
          // Renewed on Paystack, but the event never reached us
          await this.dataSource.manager.update(
            Subscription,
            { id, status: SubscriptionStatus.ACTIVE },
            { expiresAt: answer.renewedUntil },
          );
          this.logger.warn(
            `Plan ${id} was renewed on Paystack without an event; it now ends ${answer.renewedUntil.toISOString()}`,
          );
          continue;
        }

        await this.setStatus(
          id,
          storeId,
          SubscriptionStatus.ACTIVE,
          answer.retrying
            ? SubscriptionStatus.INACTIVE
            : SubscriptionStatus.EXPIRED,
        );
        this.logger.log(
          `Plan ${id} ended without a renewal (${answer.retrying ? 'payment being retried' : 'expired'})`,
        );
      } catch (error) {
        // Paystack couldn't be asked: try again next hour
        this.logger.error(`Couldn't settle overdue plan ${id}`, error as Error);
      }
    }
  }

  // What Paystack says about the plan. A plan it has no record of, or never
  // got a code for, has nothing more coming
  private async askPaystack(
    code: string | null | undefined,
    now: Date,
  ): Promise<{ renewedUntil?: Date; retrying?: boolean }> {
    if (!code) return {};

    let subscription: Record<string, unknown>;
    try {
      subscription = await fetchPaystackSubscription(code);
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 404) return {};
      throw error;
    }

    const text = (value: unknown) => (typeof value === 'string' ? value : '');
    const status = text(subscription.status).toLowerCase();
    const next = new Date(text(subscription.next_payment_date));

    if (status === 'active' && !Number.isNaN(next.getTime()) && next > now) {
      return { renewedUntil: next };
    }

    // Paystack's "attention": the last charge failed and is being retried
    return { retrying: status === 'attention' };
  }

  private async setStatus(
    id: string,
    storeId: string,
    from: SubscriptionStatus,
    to: SubscriptionStatus,
  ) {
    await this.dataSource.transaction(async (manager) => {
      // Only if nothing changed it meanwhile (a late webhook)
      const { affected } = await manager.update(
        Subscription,
        { id, status: from },
        { status: to },
      );
      if (affected) await syncStoreVisibility(manager, storeId);
    });
  }
}
