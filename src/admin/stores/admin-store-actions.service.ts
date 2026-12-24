import { AdminFlagsService } from '../flags/admin-flags.service';
import {
  BadGatewayException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Type } from 'class-transformer';
import { IsDateString, IsInt, IsUUID, Max, Min } from 'class-validator';
import { randomUUID } from 'crypto';
import { DataSource, EntityManager, In, MoreThan } from 'typeorm';
import { ListingCleanupService } from 'src/common/listing-cleanup/listing-cleanup.service';
import { ProductFavourite } from 'src/product-favourite/entities/product-favourite.entity';
import { Product } from 'src/product/entities/product.entity';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { ServiceFavourite } from 'src/service-favourite/entities/service-favourite.entity';
import { Service } from 'src/service/entities/service.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { ServiceStoreService } from 'src/service-store/service-store.service';
import {
  getTrialEnd,
  isInFreeMonth,
  PAID_STATUSES,
  syncStoreVisibility,
} from 'src/service-store/store-visibility';
import { SubscriptionPlan } from 'src/subscription-plan/entities/subscription-plan.entity';
import { Subscription } from 'src/subscription/entities/subscription.entity';
import { SubscriptionStatus } from 'src/subscription/enums/subscription-status.enum';
import { disablePaystackSubscription } from 'utils/paystack';
import { AdminError, notFound } from '../admin-errors';
import { ActionReasonDto, validationFailed } from '../admin-query';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import { AdminStoresService } from './admin-stores.service';
import type { StoreKind } from './admin-stores.service';

const DAY_MS = 24 * 60 * 60 * 1000;

export class ExtendTrialDto extends ActionReasonDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  days!: number;
}

export class GrantPlanDto extends ActionReasonDto {
  @IsUUID()
  planId!: string;

  @IsDateString()
  until!: string;
}

const invalidState = (message: string) =>
  new AdminError(HttpStatus.CONFLICT, 'INVALID_STATE', message);

// Extend a free plan, give a free plan, and close a store (admin issue #15).
// Each takes a reason, writes one audit log entry in the same transaction as
// the change, and answers with the updated StoreDetail
@Injectable()
export class AdminStoreActionsService {
  private readonly logger = new Logger('AdminStoreActions');

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AdminAuditService,
    private readonly stores: AdminStoresService,
    private readonly serviceStores: ServiceStoreService,
    private readonly listingCleanup: ListingCleanupService,
    private readonly flags: AdminFlagsService,
  ) {}

  // Adds the days to the store's running free plan, from its current end.
  // Only a service store's own free plan: a product store has no plans, and a
  // Paystack plan's billing date can't be moved from here
  async extendTrial(
    kind: StoreKind,
    id: string,
    dto: ExtendTrialDto,
    actor: AuditActor,
  ) {
    if (kind === 'product') {
      await this.findStore(kind, id);
      throw invalidState('Product stores have no free plan');
    }

    const auditLogId = await this.dataSource.transaction(async (manager) => {
      const store = await manager.findOne(ServiceStore, {
        where: { id },
        select: [
          'id',
          'name',
          'createdAt',
          'trialEndsAt',
          'trialCancelled',
          'closedAt',
        ],
        lock: { mode: 'pessimistic_write' },
      });
      if (!store) throw notFound('No service store with that ID');
      if (store.closedAt) throw invalidState('This store is closed');
      if (!isInFreeMonth(store)) {
        throw invalidState("This store isn't on a free plan that's running");
      }
      if (await this.paidPlanRunning(manager, id)) {
        throw invalidState(
          "This store is on a paid plan; its billing date can't be moved here",
        );
      }

      const before = getTrialEnd(store);
      const after = new Date(before.getTime() + dto.days * DAY_MS);
      await manager.update(ServiceStore, id, {
        trialEndsAt: after,
        // So the "ends soon" reminders go out again before the new end
        trialReminderSent: null,
      });
      await syncStoreVisibility(manager, id);

      return this.audit.record(
        actor,
        {
          action: 'store.extend_trial',
          target: { type: 'store', id, label: store.name },
          reason: dto.reason,
          before: { kind, trialEndsAt: before },
          after: { kind, trialEndsAt: after, days: dto.days },
        },
        manager,
      );
    });

    return this.answer(kind, id, auditLogId, 'The free plan is extended');
  }

  // A free plan until `until`, charged nothing. A paid plan running now is set
  // not to renew on Paystack (its paid time still counts), so the seller isn't
  // charged while the free plan lasts; they subscribe again after it ends
  async grantPlan(
    kind: StoreKind,
    id: string,
    dto: GrantPlanDto,
    actor: AuditActor,
  ) {
    if (kind === 'product') {
      await this.findStore(kind, id);
      throw validationFailed('Product stores have no plans');
    }
    const until = new Date(dto.until);
    if (until <= new Date())
      throw validationFailed('until must be in the future');

    const store = await this.dataSource.manager.findOne(ServiceStore, {
      where: { id },
      select: ['id', 'name', 'ownerId', 'closedAt'],
    });
    if (!store) throw notFound('No service store with that ID');
    if (store.closedAt) throw validationFailed('This store is closed');

    const plan = await this.dataSource.manager.findOne(SubscriptionPlan, {
      where: { id: dto.planId },
      select: ['id', 'name', 'type'],
    });
    if (!plan) throw validationFailed('planId must be an existing plan');

    // Paystack first: if it can't be stopped, nothing changes here
    const renewing = await this.dataSource.manager.find(Subscription, {
      where: {
        storeId: id,
        status: SubscriptionStatus.ACTIVE,
        isGranted: false,
      },
    });
    for (const subscription of renewing) {
      if (!subscription.subscriptionCode || !subscription.emailToken) {
        throw validationFailed(
          "The store's plan is still being set up with Paystack; try again shortly",
        );
      }
      try {
        await disablePaystackSubscription(
          subscription.subscriptionCode,
          subscription.emailToken,
        );
      } catch (error) {
        this.logger.error(
          `Stopping Paystack subscription ${subscription.id} failed`,
          error as Error,
        );
        throw new BadGatewayException(
          "Couldn't stop the store's paid plan on Paystack, so nothing was changed. Try again",
        );
      }
    }

    const auditLogId = await this.dataSource.transaction(async (manager) => {
      const previous = await this.stores.currentSubscriptions([
        await manager.findOneOrFail(ServiceStore, {
          where: { id },
          select: ['id', 'createdAt', 'trialEndsAt', 'trialCancelled'],
        }),
      ]);

      if (renewing.length) {
        await manager.update(
          Subscription,
          { id: In(renewing.map((row) => row.id)) },
          { status: SubscriptionStatus.NON_RENEWING },
        );
      }
      // A free plan given before is replaced by this one
      await manager.update(
        Subscription,
        {
          storeId: id,
          isGranted: true,
          status: In(PAID_STATUSES),
          expiresAt: MoreThan(new Date()),
        },
        { status: SubscriptionStatus.CANCELLED, expiresAt: new Date() },
      );

      await manager.save(
        manager.create(Subscription, {
          userId: store.ownerId,
          planId: plan.id,
          storeId: id,
          paystackId: 'granted',
          reference: `granted-${randomUUID()}`,
          amount: 0,
          // Ends on expiresAt like a plan set not to renew
          status: SubscriptionStatus.NON_RENEWING,
          isTrial: false,
          isGranted: true,
          expiresAt: until,
        }),
      );
      await syncStoreVisibility(manager, id);

      return this.audit.record(
        actor,
        {
          action: 'store.grant_plan',
          target: { type: 'store', id, label: store.name },
          reason: dto.reason,
          before: { kind, subscription: previous.get(id) ?? null },
          after: {
            kind,
            plan: { id: plan.id, name: plan.name, type: plan.type },
            until,
            paidPlansStoppedRenewing: renewing.length,
          },
        },
        manager,
      );
    });

    return this.answer(
      kind,
      id,
      auditLogId,
      `${plan.name} given free until ${until.toISOString()}`,
    );
  }

  // Deletes all the store's listings (as deleting a store in the app does),
  // cancels its plan without a refund, and keeps the store as closed. The
  // listings deleted are kept in the audit log's `before`
  async close(kind: StoreKind, id: string, reason: string, actor: AuditActor) {
    const store = await this.findStore(kind, id);
    if (store.closedAt) throw invalidState('This store is already closed');

    const entity = kind === 'product' ? Product : Service;
    const listings = await this.dataSource.manager.find(entity, {
      where: { storeId: id },
    });
    const subscription =
      kind === 'service'
        ? ((
            await this.stores.currentSubscriptions([store as ServiceStore])
          ).get(id) ?? null)
        : null;

    // Paystack first, as deleting a store does: if billing can't be stopped,
    // the store is left as it was
    if (kind === 'service') {
      await this.serviceStores.cancelPaystackSubscriptions(id);
    }

    let auditLogId = '';
    await this.listingCleanup.deleteListings(
      kind,
      { storeId: id },
      async (manager, listingIds) => {
        if (listingIds.length) {
          if (kind === 'product') {
            await manager.delete(ProductFavourite, {
              productId: In(listingIds),
            });
          } else {
            await manager.delete(ServiceFavourite, {
              serviceId: In(listingIds),
            });
          }
        }

        const closed = {
          closedAt: new Date(),
          closedReason: reason,
          closedById: actor.staff.id,
          closedByName: actor.staff.name.slice(0, 120),
        };
        if (kind === 'product') {
          await manager.update(ProductStore, id, closed);
        } else {
          // A granted free plan ends too; the free month is over
          await manager.update(
            Subscription,
            { storeId: id, status: In(PAID_STATUSES) },
            { status: SubscriptionStatus.CANCELLED },
          );
          await manager.update(ServiceStore, id, {
            ...closed,
            trialCancelled: true,
          });
          await syncStoreVisibility(manager, id);
        }

        await this.flags.markActioned(
          manager,
          [
            { type: 'store', id },
            ...listingIds.map((listingId) => ({
              type: 'listing' as const,
              id: listingId,
            })),
          ],
          actor,
          'store.close',
        );

        auditLogId = await this.audit.record(
          actor,
          {
            action: 'store.close',
            target: { type: 'store', id, label: store.name ?? '' },
            reason,
            before: {
              kind,
              status: 'open',
              subscription,
              listings: listings.map(listingSnapshot),
            },
            after: {
              kind,
              status: 'closed',
              listingsDeleted: listingIds.length,
            },
          },
          manager,
        );
        // The logo and banner stay: the store is kept, closed
        return [];
      },
    );

    return this.answer(kind, id, auditLogId, `${store.name} is closed`);
  }

  private async paidPlanRunning(manager: EntityManager, storeId: string) {
    return manager.exists(Subscription, {
      where: {
        storeId,
        status: In(PAID_STATUSES),
        expiresAt: MoreThan(new Date()),
      },
    });
  }

  private async findStore(kind: StoreKind, id: string) {
    const store =
      kind === 'product'
        ? await this.dataSource.manager.findOne(ProductStore, { where: { id } })
        : await this.dataSource.manager.findOne(ServiceStore, {
            where: { id },
          });
    if (!store) throw notFound(`No ${kind} store with that ID`);
    return store;
  }

  private async answer(
    kind: StoreKind,
    id: string,
    auditLogId: string,
    message: string,
  ) {
    const { data } = await this.stores.get(kind, id);
    return { status: 'success', message, auditLogId, data };
  }
}

// What the audit log keeps of each deleted listing
const listingSnapshot = (listing: Product | Service) => {
  const product = listing as Partial<Product>;
  const service = listing as Partial<Service>;
  return {
    id: listing.id,
    title: product.name ?? service.title ?? '',
    description: listing.description ?? null,
    price: Number(listing.price),
    status: listing.status,
    quantity: product.quantity ?? null,
    categoryId: listing.categoryId ?? null,
    createdAt: listing.createdAt,
  };
};
