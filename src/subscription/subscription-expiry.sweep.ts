import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource, LessThan } from 'typeorm';

import { syncStoreVisibility } from 'src/service-store/store-visibility';
import { disablePaystackSubscription } from 'utils/paystack';
import { Subscription } from './entities/subscription.entity';
import { SubscriptionStatus } from './enums/subscription-status.enum';

// How long after its end an active plan or trial waits for Paystack's renewal
// event before it's expired
export const RENEWAL_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Ends paid plans and trials whose period is over without a payment:
 * - Plans set not to renew (cancelled by the seller, or switched away from).
 *   Paystack has already stopped billing them, and may send nothing more.
 * - Active plans and trials a day past their end that no renewal event
 *   reached. A renewal only counts when Paystack sends it for a charge
 *   (invoice.update, which starts a new period), so these are expired too,
 *   never extended, and their Paystack subscription is stopped so the card
 *   isn't charged later for a plan the app shows as ended.
 * Either way the store leaves Explore unless it has another plan, and the
 * expired row keeps its plan and end date.
 */
@Injectable()
export class SubscriptionExpirySweep {
  private readonly logger = new Logger(SubscriptionExpirySweep.name);

  constructor(private readonly dataSource: DataSource) {}

  @Cron(CronExpression.EVERY_HOUR)
  async sweep(now = new Date()) {
    try {
      await this.expireNonRenewing(now);
      await this.expireOverdue(now);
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
      await this.expire(id, storeId, SubscriptionStatus.NON_RENEWING);
    }

    if (ended.length) this.logger.log(`Expired ${ended.length} plans`);
  }

  private async expireOverdue(now: Date) {
    const overdue = await this.dataSource.manager.find(Subscription, {
      where: {
        status: SubscriptionStatus.ACTIVE,
        expiresAt: LessThan(new Date(now.getTime() - RENEWAL_GRACE_MS)),
      },
      select: ['id', 'storeId', 'subscriptionCode', 'emailToken'],
    });

    for (const { id, storeId, subscriptionCode, emailToken } of overdue) {
      const expired = await this.expire(id, storeId, SubscriptionStatus.ACTIVE);
      if (!expired) continue;

      this.logger.log(`Plan ${id} ended without a renewal and was expired`);

      if (subscriptionCode && emailToken) {
        try {
          await disablePaystackSubscription(subscriptionCode, emailToken);
        } catch (error) {
          // Already stopped on Paystack, or unreachable: logged to check by hand
          this.logger.warn(
            `Couldn't stop Paystack subscription ${subscriptionCode} of expired plan ${id}: ${(error as Error).message}`,
          );
        }
      }
    }
  }

  // Only if nothing changed the row meanwhile (a late webhook)
  private async expire(id: string, storeId: string, from: SubscriptionStatus) {
    return this.dataSource.transaction(async (manager) => {
      const { affected } = await manager.update(
        Subscription,
        { id, status: from },
        { status: SubscriptionStatus.EXPIRED },
      );
      if (affected) await syncStoreVisibility(manager, storeId);
      return !!affected;
    });
  }
}
