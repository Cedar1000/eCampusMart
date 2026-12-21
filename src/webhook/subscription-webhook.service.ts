import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { User } from 'src/auth/entities/user.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { Subscription } from 'src/subscription/entities/subscription.entity';
import {
  SubscriptionRefundStatus,
  SubscriptionStatus,
} from 'src/subscription/enums/subscription-status.enum';
import { SubscriptionPlan } from 'src/subscription-plan/entities/subscription-plan.entity';
import { PlanType } from 'src/subscription-plan/enums/plan-type.enum';
import {
  DataSource,
  EntityManager,
  In,
  IsNull,
  Not,
  Repository,
} from 'typeorm';
import { sendTemplate } from 'utils/sendEmail';
import {
  renewalIssueEmail,
  storeNoticeEmail,
  subscriptionCancelledEmail,
  subscriptionSuccessEmail,
} from 'src/emails';
import { nairaShort } from 'src/emails/format';
import { Campus } from 'src/campus/entities/campus.entity';
import {
  createPaystackSubscription,
  disablePaystackSubscription,
  listPaystackSubscriptions,
  refundPaystackTransaction,
} from 'utils/paystack';
import {
  PAID_STATUSES,
  syncStoreVisibility,
} from 'src/service-store/store-visibility';
import { PushService } from 'src/notification/push.service';
import { NotificationService } from 'src/notification/notification.service';
import { NotificationType } from 'src/notification/entities/notification.entity';
import {
  formatDate,
  getSubscriptionEmail,
} from './subscription-webhook.emails';
import { asRecord, asString, PaystackEventData } from './webhook.utils';

const REFUND_STATUSES = [
  SubscriptionStatus.REFUNDING,
  SubscriptionStatus.REFUNDED,
  SubscriptionStatus.REFUND_FAILED,
];

@Injectable()
export class SubscriptionWebhookService {
  // Subscriptions that subscription.disable ended while their renewal was
  // unpaid: Paystack's retries all failed, so it gave up. notify() checks this
  // to send the cancellation email; it only holds them for that one event
  private readonly renewalGaveUp = new WeakSet<Subscription>();

  constructor(
    @InjectRepository(Subscription)
    private readonly subscriptionRepository: Repository<Subscription>,

    @InjectRepository(User)
    private readonly userRepository: Repository<User>,

    @InjectRepository(ServiceStore)
    private readonly serviceStoreRepository: Repository<ServiceStore>,

    private readonly dataSource: DataSource,

    private readonly pushService: PushService,

    private readonly notificationService: NotificationService,
  ) {}

  async handle(event: string, data: PaystackEventData) {
    const subscription = await this.process(event, data);

    // Not awaited: Paystack only needs the acknowledgement, not the email or push
    if (subscription) void this.notify(event, subscription);
  }

  // Resolves to the subscription the event changed, or null when nothing changed
  private async process(
    event: string,
    data: PaystackEventData,
  ): Promise<Subscription | null> {
    console.log({ event });

    switch (event) {
      case 'charge.success':
        return this.markSubscriptionSuccessful(this.getReference(data), data);

      case 'charge.failed':
        return this.markSubscriptionFailed(this.getReference(data));

      case 'refund.processed':
        return this.updateRefundStatus(
          data,
          SubscriptionRefundStatus.PROCESSED,
        );

      case 'refund.failed':
        return this.updateRefundStatus(data, SubscriptionRefundStatus.FAILED);

      case 'subscription.create':
        return this.linkPaystackSubscription(data);

      // Paid period still runs until the next payment date, then subscription.disable follows
      case 'subscription.not_renew':
        return this.syncSubscription(data, SubscriptionStatus.NON_RENEWING);

      case 'subscription.disable':
        return this.syncSubscription(
          data,
          data.status === 'complete'
            ? SubscriptionStatus.EXPIRED
            : SubscriptionStatus.CANCELLED,
        );

      // Sent 3 days ahead of a renewal; nothing changes until the charge is attempted
      case 'invoice.create':
        return this.subscriptionRepository.findOne({
          where: {
            subscriptionCode: asString(
              asRecord(data.subscription).subscription_code,
            ),
          },
          order: { createdAt: 'DESC' },
        });

      case 'invoice.payment_failed':
        return this.syncSubscription(
          this.subscriptionFromInvoice(data),
          SubscriptionStatus.INACTIVE,
        );

      case 'invoice.update':
        return data.paid
          ? this.renewSubscription(data)
          : this.syncSubscription(
              this.subscriptionFromInvoice(data),
              SubscriptionStatus.INACTIVE,
            );

      default:
        return null;
    }
  }

  private async notify(event: string, subscription: Subscription) {
    try {
      const [user, store, plan] = await Promise.all([
        this.userRepository.findOne({ where: { id: subscription.userId } }),
        this.serviceStoreRepository.findOne({
          where: { id: subscription.storeId },
        }),
        this.dataSource.manager.findOne(SubscriptionPlan, {
          where: { id: subscription.planId },
        }),
      ]);

      const renewalGaveUp = this.renewalGaveUp.has(subscription);

      const email = getSubscriptionEmail(
        event,
        subscription,
        store?.name || 'your store',
        plan?.type,
        renewalGaveUp,
      );

      if (!user || !email) return;

      const data = {
        storeId: subscription.storeId,
        status: subscription.status,
      };

      await this.pushService.send([user.id], {
        title: email.subject,
        body: email.message,
        data: { type: 'subscription-updated', ...data },
      });

      await this.notificationService.create({
        userId: user.id,
        type: NotificationType.SUBSCRIPTION_UPDATED,
        title: email.subject,
        body: email.message,
        data,
      });

      const kind = renewalGaveUp
        ? 'renewal-cancelled'
        : this.designedEmailKind(event, subscription);
      const success = kind === 'new' || kind === 'renewal' ? kind : null;
      const campus =
        success && store?.campusId
          ? await this.dataSource.manager.findOne(Campus, {
              where: { id: store.campusId },
            })
          : null;

      await sendTemplate(
        user.email,
        email.subject,
        success
          ? subscriptionSuccessEmail({
              firstName: user.firstName,
              renewal: success === 'renewal',
              plan: plan?.type === PlanType.YEARLY ? 'yearly' : 'monthly',
              amount: Number(subscription.amount),
              activeUntil: subscription.expiresAt
                ? formatDate(subscription.expiresAt)
                : undefined,
              store: {
                name: store?.name || 'Your store',
                logo: store?.logo,
                campus: campus?.name,
                description: store?.description,
              },
            })
          : kind === 'renewal-failed'
            ? renewalIssueEmail({
                firstName: user.firstName,
                storeName: store?.name || 'store',
                amount: nairaShort(Number(subscription.amount)),
              })
            : kind === 'renewal-cancelled'
              ? subscriptionCancelledEmail({
                  firstName: user.firstName,
                  storeName: store?.name || 'store',
                  amount: nairaShort(Number(subscription.amount)),
                })
              : storeNoticeEmail({
                  firstName: user.firstName,
                  eyebrow: 'Subscription',
                  heading: email.subject,
                  message: email.message,
                }),
      );
    } catch (error) {
      console.error('Subscription notice failed', event, error);
    }
  }

  // A paid subscription, a renewal and a failed renewal get the designed
  // emails, as does the cancellation that follows failed renewal retries
  // (renewalGaveUp); every other event (free month, a failed first payment,
  // other cancellations) keeps the plain notice
  private designedEmailKind(
    event: string,
    subscription: Subscription,
  ): 'new' | 'renewal' | 'renewal-failed' | null {
    if (event === 'charge.success' && !subscription.isTrial) return 'new';

    if (event === 'invoice.update' || event === 'invoice.payment_failed') {
      return subscription.status === SubscriptionStatus.ACTIVE
        ? event === 'invoice.update'
          ? 'renewal'
          : null
        : 'renewal-failed';
    }

    return null;
  }

  private getReference(data: PaystackEventData) {
    const reference = asString(data.reference);

    if (!reference) {
      throw new BadRequestException('Missing transaction reference');
    }

    return reference;
  }

  private async markSubscriptionSuccessful(
    reference: string,
    data: PaystackEventData,
  ) {
    let storeDeleted = false;
    let alreadyOnPlan = false;
    let shouldRefund = false;
    let refunded: Subscription | null = null;

    const subscription = await this.dataSource.transaction(async (manager) => {
      const subscription = await manager.findOne(Subscription, {
        where: { reference },
        lock: { mode: 'pessimistic_write' },
      });

      if (
        subscription &&
        [
          SubscriptionStatus.REFUNDING,
          SubscriptionStatus.REFUNDED,
          SubscriptionStatus.REFUND_FAILED,
        ].includes(subscription.status)
      ) {
        return null;
      }

      // A checkout paid after its store was deleted: nothing to activate, so refund it
      if (!subscription) {
        // Renewals and provider-managed plan charges have no checkout row; they
        // are reconciled by invoice events and must not be mistaken for extras.
        return null;
      }

      // Different checkouts have different references. Lock the store row too,
      // so simultaneous charge.success events cannot both start a plan.
      const store = await manager.findOne(ServiceStore, {
        where: { id: subscription.storeId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!store) {
        storeDeleted = true;
        subscription.status = SubscriptionStatus.REFUNDING;
        subscription.refundStatus = SubscriptionRefundStatus.PENDING;
        await manager.save(subscription);
        shouldRefund = true;
        return null;
      }

      // Only the first charge uses our reference; renewals are settled by invoice.update.
      // A checkout replaced by a newer one is expired with no code, but was still paid.
      const isOpenCheckout =
        subscription?.status === SubscriptionStatus.PENDING ||
        subscription?.status === SubscriptionStatus.FAILED ||
        (subscription?.status === SubscriptionStatus.EXPIRED &&
          !subscription.subscriptionCode);

      if (!isOpenCheckout) {
        // A charge that arrives after a checkout was marked failed still succeeded
        // at Paystack; refund it instead of preserving a misleading failed state.
        if (
          !subscription.subscriptionCode &&
          [
            SubscriptionStatus.FAILED,
            SubscriptionStatus.CANCELLED,
            SubscriptionStatus.INACTIVE,
          ].includes(subscription.status) &&
          ![
            SubscriptionStatus.REFUNDING,
            SubscriptionStatus.REFUNDED,
            SubscriptionStatus.REFUND_FAILED,
          ].includes(subscription.status)
        ) {
          subscription.status = SubscriptionStatus.REFUNDING;
          subscription.refundStatus = SubscriptionRefundStatus.PENDING;
          await manager.save(subscription);
          shouldRefund = true;
        }
        return null;
      }

      // A trial charge only checks the card and is refunded, so its amount can differ
      if (!subscription.isTrial && !this.isPaidInFull(subscription, data)) {
        subscription.status = SubscriptionStatus.REFUNDING;
        subscription.refundStatus = SubscriptionRefundStatus.PENDING;
        await manager.save(subscription);
        shouldRefund = true;
        return null;
      }

      // A second checkout paid after the store's plan started (e.g. an older,
      // replaced one): the store keeps one plan, and this payment is given back
      if (
        await manager.exists(Subscription, {
          where: {
            storeId: subscription.storeId,
            id: Not(subscription.id),
            status: In(PAID_STATUSES),
          },
        })
      ) {
        alreadyOnPlan = true;
        subscription.status = SubscriptionStatus.REFUNDING;
        subscription.refundStatus = SubscriptionRefundStatus.PENDING;
        await manager.save(subscription);
        shouldRefund = true;
        return null;
      }

      subscription.status = SubscriptionStatus.ACTIVE;

      // Throws before commit, so Paystack retries the webhook if it fails
      if (subscription.isTrial)
        await this.startTrialBilling(subscription, data);

      await manager.save(subscription);
      await this.useUpFreeTrial(manager, subscription.storeId);

      // A plan paid during the free plan replaces it, so the free time can't keep the
      // store listed if the plan is cancelled later
      if (!subscription.isTrial) {
        await manager.update(ServiceStore, subscription.storeId, {
          trialEndsAt: new Date(),
        });
      }

      await syncStoreVisibility(manager, subscription.storeId);

      return subscription;
    });

    if (shouldRefund) {
      refunded = await this.subscriptionRepository.findOne({
        where: { reference },
      });
      if (alreadyOnPlan)
        console.error('Store already on a plan, refunding', reference);
      if (storeDeleted)
        console.error(
          'Subscription paid for a deleted store, refunding',
          reference,
        );
      try {
        await refundPaystackTransaction(reference);
      } catch (error) {
        console.error('Subscription checkout refund failed', reference, error);
      }
      // Its Paystack subscription would otherwise bill the store every period.
      // If subscription.create hasn't arrived yet, it's disabled when it does
      if (refunded) {
        await this.disableRefundedCheckoutBilling(refunded);
        await this.disableUnusedPlanBilling(refunded, data);
      }
      return null;
    }

    // The trial charge only checked the card, so give it back
    if (subscription?.isTrial) {
      await this.requestTrialChargeRefund(reference);
    }

    return subscription;
  }

  // Paystack amounts are in kobo, like ours. Subscriptions don't store a currency
  private isPaidInFull(subscription: Subscription, data: PaystackEventData) {
    const matches = Number(data.amount) === Number(subscription.amount);

    if (!matches) {
      console.error('Subscription not activated: payment does not match', {
        reference: subscription.reference,
        expected: subscription.amount,
        paid: data.amount,
      });
    }

    return matches;
  }

  // Billing for the plan starts on Paystack when the store's free month ends
  private async startTrialBilling(
    subscription: Subscription,
    data: PaystackEventData,
  ) {
    const authorization = asRecord(data.authorization);

    if (!authorization.reusable) {
      throw new BadRequestException(
        'Trial card cannot be charged again, so billing cannot be scheduled',
      );
    }

    // Paystack needs a start date in the future, even if the free month ran out meanwhile
    subscription.expiresAt = new Date(
      Math.max(
        new Date(subscription.expiresAt).getTime(),
        Date.now() + 60 * 60 * 1000,
      ),
    );

    await createPaystackSubscription({
      customer: asString(asRecord(data.customer).customer_code),
      plan: subscription.paystackId,
      authorization: asString(authorization.authorization_code),
      start_date: subscription.expiresAt.toISOString(),
    });
  }

  // The store's first plan uses up its free trial, so later checkouts bill straight away
  private async useUpFreeTrial(manager: EntityManager, storeId: string) {
    await manager.update(ServiceStore, storeId, { hasFreeTrial: false });
  }

  private async markSubscriptionFailed(reference: string) {
    const subscription = await this.subscriptionRepository.findOne({
      where: { reference },
    });

    if (!subscription || subscription.status !== SubscriptionStatus.PENDING) {
      return null;
    }

    subscription.status = SubscriptionStatus.FAILED;
    await this.subscriptionRepository.save(subscription);

    return subscription;
  }

  private async updateRefundStatus(
    data: PaystackEventData,
    status:
      SubscriptionRefundStatus.PROCESSED | SubscriptionRefundStatus.FAILED,
  ) {
    const reference =
      asString(data.transaction_reference) ||
      asString(asRecord(data.transaction).reference) ||
      asString(data.reference);
    if (!reference)
      throw new BadRequestException('Missing transaction reference');

    return this.dataSource.transaction(async (manager) => {
      const subscription = await manager.findOne(Subscription, {
        where: { reference },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !subscription ||
        (subscription.status !== SubscriptionStatus.REFUNDING &&
          subscription.refundStatus !== SubscriptionRefundStatus.PENDING)
      ) {
        return null;
      }
      subscription.refundStatus = status;
      if (subscription.status === SubscriptionStatus.REFUNDING) {
        subscription.status =
          status === SubscriptionRefundStatus.PROCESSED
            ? SubscriptionStatus.REFUNDED
            : SubscriptionStatus.REFUND_FAILED;
      }
      return manager.save(subscription);
    });
  }

  private async requestTrialChargeRefund(reference: string) {
    const claimed = await this.subscriptionRepository
      .createQueryBuilder()
      .update(Subscription)
      .set({ refundStatus: SubscriptionRefundStatus.PENDING })
      .where('reference = :reference AND "refundStatus" IS NULL', { reference })
      .execute();
    if (!claimed.affected) return;

    try {
      await refundPaystackTransaction(reference);
    } catch (error) {
      console.error('Trial card check refund failed', reference, error);
    }
  }

  // Invoice events nest the subscription; reshape them like subscription.* payloads
  private subscriptionFromInvoice(data: PaystackEventData) {
    return { ...asRecord(data.subscription), customer: data.customer };
  }

  private async syncSubscription(
    data: PaystackEventData,
    status: SubscriptionStatus,
  ) {
    const subscriptionCode = asString(data.subscription_code);

    return this.dataSource.transaction(async (manager) => {
      const subscription = await this.findSubscription(manager, {
        subscriptionCode,
        email: asString(asRecord(data.customer).email),
        planCode: asString(asRecord(data.plan).plan_code),
      });

      console.log({ subscription });

      if (!subscription) {
        console.error('Subscription not found', { subscriptionCode, status });
        return null;
      }

      if (
        [
          SubscriptionStatus.REFUNDING,
          SubscriptionStatus.REFUNDED,
          SubscriptionStatus.REFUND_FAILED,
        ].includes(subscription.status)
      ) {
        return null;
      }

      // A plan that already ended (the expiry sweep stops its Paystack
      // subscription) stays expired, without a second notice
      if (
        subscription.status === SubscriptionStatus.EXPIRED &&
        [SubscriptionStatus.CANCELLED, SubscriptionStatus.EXPIRED].includes(
          status,
        )
      ) {
        return null;
      }

      // A plan the seller cancelled runs to the end of its paid period, but Paystack
      // sends subscription.disable as soon as it's cancelled
      if (
        status === SubscriptionStatus.CANCELLED &&
        subscription.status === SubscriptionStatus.NON_RENEWING &&
        new Date(subscription.expiresAt) > new Date()
      ) {
        return null;
      }

      // Paystack can deliver the same event more than once
      const changed =
        subscription.status !== status ||
        (!!subscriptionCode &&
          subscription.subscriptionCode !== subscriptionCode);

      // subscription.create can arrive before charge.success and activate the checkout
      const activated =
        subscription.status === SubscriptionStatus.PENDING &&
        status === SubscriptionStatus.ACTIVE;

      // A failed renewal leaves the subscription INACTIVE while Paystack retries
      // the card; subscription.disable then means every retry failed
      if (
        changed &&
        subscription.status === SubscriptionStatus.INACTIVE &&
        [SubscriptionStatus.CANCELLED, SubscriptionStatus.EXPIRED].includes(
          status,
        )
      ) {
        this.renewalGaveUp.add(subscription);
      }

      subscription.status = status;

      if (subscriptionCode) subscription.subscriptionCode = subscriptionCode;

      const emailToken = asString(data.email_token);
      if (emailToken) subscription.emailToken = emailToken;

      const nextPaymentDate = new Date(asString(data.next_payment_date));

      if (
        status === SubscriptionStatus.ACTIVE &&
        !Number.isNaN(nextPaymentDate.getTime())
      ) {
        subscription.expiresAt = nextPaymentDate;
      }

      await manager.save(subscription);
      if (activated) await this.useUpFreeTrial(manager, subscription.storeId);
      await syncStoreVisibility(manager, subscription.storeId);

      return changed ? subscription : null;
    });
  }

  // Paystack can emit subscription.create before charge.success. Link its code
  // for later cancellation, but don't treat the checkout as paid until the charge
  // is confirmed. This also leaves duplicate checkouts eligible for refund.
  private async linkPaystackSubscription(data: PaystackEventData) {
    const subscriptionCode = asString(data.subscription_code);
    const linked = await this.dataSource.transaction(async (manager) => {
      const who = {
        subscriptionCode,
        email: asString(asRecord(data.customer).email),
        planCode: asString(asRecord(data.plan).plan_code),
      };
      const subscription =
        (await this.findSubscription(manager, who)) ??
        // A refunded checkout's code can arrive after its refund
        (await this.findUnlinkedRefund(manager, who));
      if (!subscription) return null;

      const emailToken = asString(data.email_token);
      if (subscriptionCode) subscription.subscriptionCode = subscriptionCode;
      if (emailToken) subscription.emailToken = emailToken;

      if (PAID_STATUSES.includes(subscription.status)) {
        const nextPaymentDate = new Date(asString(data.next_payment_date));
        if (!Number.isNaN(nextPaymentDate.getTime())) {
          subscription.expiresAt = nextPaymentDate;
        }
      }

      await manager.save(subscription);
      return subscription;
    });

    if (linked && REFUND_STATUSES.includes(linked.status)) {
      await this.disableRefundedCheckoutBilling(linked);
    }

    return null;
  }

  // A refunded checkout must not bill the store: Paystack made a subscription for
  // it when it was paid. Every checkout for a plan makes an identical one, so a
  // code a paid row uses is never disabled, whichever checkout it came from
  private async disableRefundedCheckoutBilling(subscription: Subscription) {
    const { subscriptionCode, emailToken, reference } = subscription;
    if (!subscriptionCode || !emailToken) return;

    const inUse = await this.subscriptionRepository.exists({
      where: { subscriptionCode, status: In(PAID_STATUSES) },
    });
    if (inUse) return;

    try {
      await disablePaystackSubscription(subscriptionCode, emailToken);
      console.error("Disabled the refunded checkout's Paystack subscription", {
        reference,
        subscriptionCode,
      });
    } catch (error) {
      console.error(
        "Disabling a refunded checkout's Paystack subscription failed",
        { reference, subscriptionCode },
        error,
      );
    }
  }

  // Paystack made a subscription for the refunded payment, but its code may have
  // arrived before the charge and been linked to nothing. Any of the customer's
  // active subscriptions on the plan that no paid or pending checkout uses
  // belongs to no plan, so it's disabled
  private async disableUnusedPlanBilling(
    refunded: Subscription,
    data: PaystackEventData,
  ) {
    const customerId = Number(asRecord(data.customer).id);
    const planId = Number(asRecord(data.plan).id);
    if (!customerId || !planId) return;

    try {
      const onPaystack = await listPaystackSubscriptions(customerId, planId);
      const live = await this.subscriptionRepository.find({
        where: {
          userId: refunded.userId,
          paystackId: refunded.paystackId,
          status: In([...PAID_STATUSES, SubscriptionStatus.PENDING]),
        },
        select: ['id', 'subscriptionCode'],
      });
      const usedCodes = new Set(
        live.map((row) => row.subscriptionCode).filter(Boolean),
      );
      // A paid or pending checkout whose code hasn't arrived yet owns one of the
      // unused subscriptions, so that many are kept. They're identical, so it
      // doesn't matter which
      let keep = live.filter((row) => !row.subscriptionCode).length;

      const unused = onPaystack.filter(
        (sub) =>
          sub.status === 'active' && !usedCodes.has(sub.subscription_code),
      );

      for (const sub of unused) {
        if (keep > 0) {
          keep -= 1;
          continue;
        }
        await disablePaystackSubscription(
          sub.subscription_code,
          sub.email_token,
        );
        console.error('Disabled an unused Paystack subscription', {
          reference: refunded.reference,
          subscriptionCode: sub.subscription_code,
        });
      }
    } catch (error) {
      console.error(
        'Checking for unused Paystack subscriptions failed',
        refunded.reference,
        error,
      );
    }
  }

  // The customer's latest refunded checkout for the plan with no code yet
  private async findUnlinkedRefund(
    manager: EntityManager,
    { email, planCode }: { email: string; planCode: string },
  ) {
    if (!email || !planCode) return null;

    const user = await manager.findOne(User, {
      where: { email },
      select: ['id'],
    });
    if (!user) return null;

    return manager.findOne(Subscription, {
      where: {
        userId: user.id,
        paystackId: planCode,
        subscriptionCode: IsNull(),
        status: In(REFUND_STATUSES),
      },
      order: { createdAt: 'DESC' },
      lock: { mode: 'pessimistic_write' },
    });
  }

  // Keeps a trail: the row for the period that just ended is expired and the new
  // period gets its own row, carrying the Paystack subscription code forward
  private async renewSubscription(data: PaystackEventData) {
    const invoiceSubscription = asRecord(data.subscription);

    const subscriptionCode = asString(invoiceSubscription.subscription_code);

    const chargeReference = asString(asRecord(data.transaction).reference);
    const reference = chargeReference || asString(data.invoice_code);

    let storeGone = null as Subscription | null;

    const renewed = await this.dataSource.transaction(async (manager) => {
      const previous = await this.findSubscription(manager, {
        subscriptionCode,
        email: '',
        planCode: '',
      });

      if (!previous || !reference) {
        console.error('Unable to renew subscription', {
          subscriptionCode,
          reference,
        });
        return null;
      }

      // Paystack can deliver the same invoice more than once
      if (await manager.exists(Subscription, { where: { reference } })) {
        return null;
      }

      // Paystack billed a store that has been deleted (its billing outlived the
      // store): there is nothing to renew, so the charge is kept as a refund
      if (
        !(await manager.exists(ServiceStore, {
          where: { id: previous.storeId },
        }))
      ) {
        previous.status = SubscriptionStatus.CANCELLED;
        await manager.save(previous);

        storeGone = await manager.save(
          manager.create(Subscription, {
            userId: previous.userId,
            planId: previous.planId,
            storeId: previous.storeId,
            paystackId: previous.paystackId,
            amount: previous.amount,
            subscriptionCode,
            emailToken:
              asString(invoiceSubscription.email_token) || previous.emailToken,
            reference,
            status: SubscriptionStatus.REFUNDING,
            refundStatus: SubscriptionRefundStatus.PENDING,
            expiresAt: new Date(),
          }),
        );

        return null;
      }

      previous.status = SubscriptionStatus.EXPIRED;
      await manager.save(previous);

      const renewed = await manager.save(
        manager.create(Subscription, {
          userId: previous.userId,
          planId: previous.planId,
          storeId: previous.storeId,
          paystackId: previous.paystackId,
          amount: previous.amount,
          subscriptionCode,
          emailToken:
            asString(invoiceSubscription.email_token) || previous.emailToken,
          reference,
          status: SubscriptionStatus.ACTIVE,
          expiresAt: await this.getRenewalExpiry(
            manager,
            previous.planId,
            invoiceSubscription.next_payment_date,
          ),
        }),
      );

      await syncStoreVisibility(manager, previous.storeId);

      return renewed;
    });

    if (storeGone)
      await this.refundDeletedStoreRenewal(storeGone, chargeReference);

    return renewed;
  }

  // No renewal email: the charge is given back and the billing stopped, so the
  // owner isn't charged for the deleted store again
  private async refundDeletedStoreRenewal(
    subscription: Subscription,
    chargeReference: string,
  ) {
    const { subscriptionCode, emailToken, storeId } = subscription;
    console.error('Renewal charged for a deleted store, refunding', {
      storeId,
      reference: subscription.reference,
    });

    if (chargeReference) {
      try {
        await refundPaystackTransaction(chargeReference);
      } catch (error) {
        console.error(
          'Deleted store renewal refund failed',
          chargeReference,
          error,
        );
      }
    } else {
      console.error(
        'Deleted store renewal has no transaction reference, refund it by hand',
        subscription.reference,
      );
    }

    if (!subscriptionCode || !emailToken) return;

    try {
      await disablePaystackSubscription(subscriptionCode, emailToken);
    } catch (error) {
      console.error(
        "Disabling a deleted store's Paystack subscription failed",
        subscriptionCode,
        error,
      );
    }
  }

  private async getRenewalExpiry(
    manager: EntityManager,
    planId: string,
    nextPaymentDate: unknown,
  ) {
    const expiresAt = new Date(asString(nextPaymentDate));

    if (!Number.isNaN(expiresAt.getTime())) return expiresAt;

    const plan = await manager.findOne(SubscriptionPlan, {
      where: { id: planId },
    });
    const days = plan?.type === PlanType.YEARLY ? 365 : 30;

    return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  }

  private async findSubscription(
    manager: EntityManager,
    {
      subscriptionCode,
      email,
      planCode,
    }: { subscriptionCode: string; email: string; planCode: string },
  ) {
    if (subscriptionCode) {
      // Renewals share the code, so the latest row is the current period
      const subscription = await manager.findOne(Subscription, {
        where: { subscriptionCode },
        order: { createdAt: 'DESC' },
        lock: { mode: 'pessimistic_write' },
      });

      if (subscription) return subscription;
    }

    if (!email || !planCode) return null;

    // Not linked to a Paystack subscription yet: Paystack gives no reference here,
    // so fall back to the customer's latest unlinked checkout for the plan
    const user = await manager.findOne(User, {
      where: { email },
      select: ['id'],
    });

    if (!user) return null;

    return manager.findOne(Subscription, {
      where: {
        userId: user.id,
        paystackId: planCode,
        subscriptionCode: IsNull(),
        status: In([SubscriptionStatus.PENDING, SubscriptionStatus.ACTIVE]),
      },
      order: { createdAt: 'DESC' },
      lock: { mode: 'pessimistic_write' },
    });
  }
}
