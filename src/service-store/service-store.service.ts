import {
  BadGatewayException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type IQuery from 'interfaces/query.Interface';
import * as factory from 'utils/handlerFactory';
import { disablePaystackSubscription } from 'utils/paystack';
import { In, Not, IsNull, Repository } from 'typeorm';
import { ListingCleanupService } from 'src/common/listing-cleanup/listing-cleanup.service';
import { SubscriptionPlan } from 'src/subscription-plan/entities/subscription-plan.entity';
import { Subscription } from 'src/subscription/entities/subscription.entity';
import { SubscriptionStatus } from 'src/subscription/enums/subscription-status.enum';
import { CreateServiceStoreDto } from './dto/create-service-store.dto';
import { UpdateServiceStoreDto } from './dto/update-service-store.dto';
import { ServiceStore } from './entities/service-store.entity';
import { ServiceFavourite } from 'src/service-favourite/entities/service-favourite.entity';
import {
  getTrialEnd,
  isInFreeMonth,
  isRunningTrial,
  PAID_STATUSES,
} from './store-visibility';
import { assertStoreOpen } from 'src/common/store-closure/store-closure';

@Injectable()
export class ServiceStoreService {
  constructor(
    @InjectRepository(ServiceStore)
    private readonly serviceStoreRepo: Repository<ServiceStore>,

    @InjectRepository(Subscription)
    private readonly subscriptionRepo: Repository<Subscription>,

    @InjectRepository(SubscriptionPlan)
    private readonly subscriptionPlanRepo: Repository<SubscriptionPlan>,

    private readonly listingCleanupService: ListingCleanupService,
  ) {}

  // New stores are off Explore until they start their free trial (POST
  // /subscriptions/start-free-trial) or a plan. trialEndsAt is set so getTrialEnd
  // doesn't fall back to the old automatic free month
  async createServiceStore(createServiceStoreDto: CreateServiceStoreDto) {
    return await factory.createOne(this.serviceStoreRepo, {
      ...createServiceStoreDto,
      trialEndsAt: new Date(),
      hasActiveSubscription: false,
    });
  }

  // Every store, with or without a plan, for the admin back office
  async findAll(
    query: Partial<IQuery>,
    where?: Record<string, unknown>,
    anyOf?: Record<string, unknown>[][],
  ) {
    return await factory.getAll(this.serviceStoreRepo, query, where, anyOf);
  }

  // Buyers only see stores on Explore; sellers always see their own
  async findAllServiceStores(
    query: Partial<IQuery> & {
      ownerId?: string;
      hasActiveSubscription?: boolean;
    },
    userId: string,
  ) {
    if (query.ownerId !== userId) query.hasActiveSubscription = true;

    return await factory.getAll(this.serviceStoreRepo, query);
  }

  async findServiceStoreById(
    id: string,
    query: Partial<IQuery>,
    userId: string,
  ) {
    const data = await factory.getOne(this.serviceStoreRepo, id, query);
    const store = data.data as ServiceStore;

    if (store.ownerId !== userId && !store.hasActiveSubscription) {
      throw new NotFoundException('No resource with that ID');
    }

    return { ...data, data: await this.withSubscription(store) };
  }

  async findMine(ownerId: string) {
    const store = await this.serviceStoreRepo.findOne({ where: { ownerId } });

    if (!store) throw new NotFoundException('You do not have a service store');

    return {
      status: 'success',
      message: 'Get One successful!',
      data: await this.withSubscription(store),
    };
  }

  private async withSubscription<T extends ServiceStore>(store: T) {
    return { ...store, subscription: await this.getSubscriptionState(store) };
  }

  /**
   * trial: in the free trial (a plan starting after it) or an old free month · active:
   * on a paid plan · canceled: the seller cancelled the free month or plan · expired:
   * the free month or plan ran out. isFreeTrial is true while the store isn't paying
   * yet (a free trial or an old free month), isOnExplore is what Explore currently
   * shows, and canStartFreeTrial whether POST /subscriptions/start-free-trial would be
   * allowed. The store's own hasFreeTrial means "hasn't used its free trial yet" and
   * hasActiveSubscription means "on Explore"; the app should read these fields instead.
   */
  private async getSubscriptionState(store: ServiceStore) {
    const trialEndsAt = getTrialEnd(store);

    // Newest first. During a switch there are two: the plan still running (now
    // non-renewing) and the next one, saved active, starting when it ends
    const paid = await this.subscriptionRepo.find({
      where: { storeId: store.id, status: In(PAID_STATUSES) },
      order: { createdAt: 'DESC' },
    });

    if (paid.length) {
      const now = new Date();
      const [latest] = paid;
      // A free plan staff gave (admin issue #15) is the plan while it lasts;
      // the paid plan it replaced was set not to renew
      const granted = paid.find(
        (row) => row.isGranted && new Date(row.expiresAt) > now,
      );
      const running = granted
        ? undefined
        : paid.find(
            (row) =>
              row !== latest &&
              row.status === SubscriptionStatus.NON_RENEWING &&
              new Date(row.expiresAt) > now,
          );
      const current = granted ?? running ?? latest;
      const next = running ? latest : null;

      const plans = await this.subscriptionPlanRepo.find({
        where: { id: In([current.planId, ...(next ? [next.planId] : [])]) },
        select: ['id', 'name', 'type'],
      });
      const planOf = (row: Subscription) =>
        plans.find((plan) => plan.id === row.planId) ?? null;

      const isFreeTrial = isRunningTrial(current, now);

      return {
        status: isFreeTrial ? 'trial' : 'active',
        isFreeTrial,
        plan: planOf(current),
        // When the plan running now stops, or renews if `renews`. During a free
        // trial it's the first charge, when the plan starts being paid for
        endsAt: current.expiresAt,
        renews: current.status === SubscriptionStatus.ACTIVE,
        // Given free by eCampusMart: nothing is charged, and it doesn't renew
        isGranted: current.isGranted,
        // Only while the store isn't paying yet; the same date as endsAt
        trialEndsAt: isFreeTrial ? current.expiresAt : null,
        // The plan switched to, charged for the first time on startsAt
        nextPlan: next
          ? { plan: planOf(next), startsAt: next.expiresAt }
          : null,
        isOnExplore: store.hasActiveSubscription,
        canStartFreeTrial: false,
      };
    }

    if (isInFreeMonth(store)) {
      return {
        status: 'trial',
        isFreeTrial: true,
        plan: null,
        endsAt: trialEndsAt,
        renews: false,
        trialEndsAt,
        nextPlan: null,
        isOnExplore: store.hasActiveSubscription,
        canStartFreeTrial: false,
      };
    }

    // Abandoned checkouts never got a Paystack code, so they don't count as a plan
    const lastPlan = await this.subscriptionRepo.findOne({
      where: { storeId: store.id, subscriptionCode: Not(IsNull()) },
      order: { createdAt: 'DESC' },
    });

    // A free trial cancelled before its end still counts as cancelled, not expired
    const cancelledTrial = store.trialCancelled && trialEndsAt > new Date();

    // The plan that ended, and when, so the app can say so. Without one, the
    // free month's end (none for a free month cancelled early)
    const lastPlanType = lastPlan
      ? await this.subscriptionPlanRepo.findOne({
          where: { id: lastPlan.planId },
          select: ['id', 'name', 'type'],
        })
      : null;

    return {
      status:
        cancelledTrial || lastPlan?.status === SubscriptionStatus.CANCELLED
          ? 'canceled'
          : 'expired',
      isFreeTrial: false,
      plan: lastPlanType,
      endsAt: lastPlan
        ? lastPlan.expiresAt
        : cancelledTrial
          ? null
          : trialEndsAt,
      renews: false,
      trialEndsAt,
      nextPlan: null,
      isOnExplore: store.hasActiveSubscription,
      canStartFreeTrial: !!store.hasFreeTrial,
    };
  }

  // For /auth/me: the seller's store with the same status as its store page
  async findByOwnerId(ownerId: string) {
    const store = await this.serviceStoreRepo.findOne({
      where: { ownerId },
      select: [
        'id',
        'name',
        'logo',
        'createdAt',
        'trialEndsAt',
        'trialCancelled',
        'hasActiveSubscription',
        'hasFreeTrial',
      ],
    });

    return store ? this.withSubscription(store) : null;
  }

  async updateServiceStore(
    id: string,
    updateServiceStoreDto: UpdateServiceStoreDto,
  ) {
    assertStoreOpen(
      await this.serviceStoreRepo.findOne({
        where: { id },
        select: ['id', 'closedAt'],
      }),
    );

    return await factory.updateOne(
      this.serviceStoreRepo,
      id,
      updateServiceStoreDto,
    );
  }

  // Deleting a store deletes its services, their photos and favourites with it
  async deleteServiceStore(id: string) {
    const store = await this.serviceStoreRepo.findOne({
      where: { id },
      select: ['id', 'logoKey', 'bannerKey', 'closedAt'],
    });

    if (!store) throw new NotFoundException('No resource with that ID');
    assertStoreOpen(store);

    await this.cancelPaystackSubscriptions(id);

    await this.listingCleanupService.deleteListings(
      'service',
      { storeId: id },
      async (manager, serviceIds) => {
        if (serviceIds.length) {
          await manager.delete(ServiceFavourite, { serviceId: In(serviceIds) });
        }
        await manager.delete(ServiceStore, id);

        return [store.logoKey, store.bannerKey].filter(Boolean);
      },
    );

    return { status: 'success', message: 'delete successful!' };
  }

  // Stop Paystack billing first, so a failure leaves the store in place instead of charging for nothing
  // Also used when staff close a store (admin issue #15)
  async cancelPaystackSubscriptions(storeId: string) {
    const subscriptions = await this.subscriptionRepo.find({
      where: {
        storeId,
        status: In([
          SubscriptionStatus.ACTIVE,
          SubscriptionStatus.NON_RENEWING,
          SubscriptionStatus.INACTIVE,
        ]),
      },
    });

    console.log({ subscriptions });

    // Just paid: Paystack hasn't sent the subscription code yet, so it can't be
    // cancelled, and deleting now would leave Paystack billing a deleted store
    // if (subscriptions.some(({ subscriptionCode }) => !subscriptionCode)) {
    //   throw new BadRequestException(
    //     'Subscription is still being set up, please try again shortly',
    //   );
    // }

    // An unfinished checkout paid after the store is gone is refunded by the webhook
    await this.subscriptionRepo.update(
      { storeId, status: SubscriptionStatus.PENDING },
      { status: SubscriptionStatus.FAILED },
    );

    for (const subscription of subscriptions) {
      try {
        await disablePaystackSubscription(
          subscription.subscriptionCode as string,
          subscription.emailToken as string,
        );
      } catch (error) {
        console.error('Paystack subscription disable failed', error);

        throw new BadGatewayException(
          'Could not cancel the store subscription, please try again',
        );
      }

      subscription.status = SubscriptionStatus.CANCELLED;
      await this.subscriptionRepo.save(subscription);
    }
  }
}
