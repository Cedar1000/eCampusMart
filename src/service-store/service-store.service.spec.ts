import { NotFoundException } from '@nestjs/common';
import { ListingCleanupService } from 'src/common/listing-cleanup/listing-cleanup.service';
import { Subscription } from 'src/subscription/entities/subscription.entity';
import { SubscriptionStatus } from 'src/subscription/enums/subscription-status.enum';
import { SubscriptionPlan } from 'src/subscription-plan/entities/subscription-plan.entity';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ServiceStore } from './entities/service-store.entity';
import { ServiceStoreService } from './service-store.service';

const DAY = 24 * 60 * 60 * 1000;

const PLANS = [
  { id: 'plan-1', name: 'Monthly', type: 'monthly' },
  { id: 'plan-2', name: 'Yearly', type: 'yearly' },
];

describe('ServiceStoreService', () => {
  let service: ServiceStoreService;
  let storeRepo: {
    find: jest.Mock;
    count: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let subscriptionRepo: { findOne: jest.Mock; find: jest.Mock };

  const store = (fields: Partial<ServiceStore> = {}) =>
    ({
      id: 'store-1',
      ownerId: 'owner-1',
      createdAt: new Date(),
      trialEndsAt: null,
      trialCancelled: false,
      hasActiveSubscription: true,
      ...fields,
    }) as ServiceStore;

  const whereOfFind = () =>
    JSON.stringify(
      (storeRepo.find.mock.calls[0] as [{ where: unknown }])[0].where,
    );

  beforeEach(async () => {
    storeRepo = {
      find: jest.fn(() => [store()]),
      count: jest.fn(() => 1),
      create: jest.fn((row: unknown) => row),
      save: jest.fn((row: unknown) => row),
    };
    subscriptionRepo = {
      findOne: jest.fn(() => null),
      find: jest.fn(() => []),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ServiceStoreService,
        { provide: getRepositoryToken(ServiceStore), useValue: storeRepo },
        {
          provide: getRepositoryToken(Subscription),
          useValue: subscriptionRepo,
        },
        {
          provide: getRepositoryToken(SubscriptionPlan),
          useValue: {
            find: jest.fn(() => PLANS),
            findOne: jest.fn(
              ({ where }: { where: { id: string } }) =>
                PLANS.find((plan) => plan.id === where.id) ?? null,
            ),
          },
        },
        { provide: ListingCleanupService, useValue: {} },
      ],
    }).compile();

    service = module.get<ServiceStoreService>(ServiceStoreService);
  });

  it('starts a new store off Explore, with no automatic free month', async () => {
    await service.createServiceStore({ name: 'Ada Cuts' } as never);

    const [row] = storeRepo.create.mock.calls[0] as [Partial<ServiceStore>];

    expect(row.hasActiveSubscription).toBe(false);
    expect(row.trialEndsAt!.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('only lists stores on Explore to buyers', async () => {
    await service.findAllServiceStores({}, 'buyer-1');

    expect(whereOfFind()).toContain('hasActiveSubscription');
  });

  it("lists all of the seller's own stores", async () => {
    await service.findAllServiceStores({ ownerId: 'owner-1' }, 'owner-1');

    expect(whereOfFind()).not.toContain('hasActiveSubscription');
  });

  it('hides a store that is off Explore from buyers, not from its owner', async () => {
    storeRepo.find.mockReturnValue([store({ hasActiveSubscription: false })]);

    await expect(
      service.findServiceStoreById('store-1', {}, 'buyer-1'),
    ).rejects.toThrow(NotFoundException);

    await expect(
      service.findServiceStoreById('store-1', {}, 'owner-1'),
    ).resolves.toBeDefined();
  });

  describe('subscription status', () => {
    const statusOf = async (fields: Partial<ServiceStore>) => {
      storeRepo.find.mockReturnValue([store(fields)]);

      const { data } = await service.findServiceStoreById(
        'store-1',
        {},
        'owner-1',
      );

      return data.subscription;
    };

    it('is trial during the free month', async () => {
      await expect(statusOf({ createdAt: new Date() })).resolves.toEqual(
        expect.objectContaining({
          status: 'trial',
          isFreeTrial: true,
          isOnExplore: true,
        }),
      );
    });

    it('is active on a paid plan, with no trial date', async () => {
      subscriptionRepo.find.mockReturnValueOnce([
        {
          planId: 'plan-1',
          status: SubscriptionStatus.ACTIVE,
          expiresAt: new Date(Date.now() + 30 * DAY),
        },
      ]);

      await expect(statusOf({})).resolves.toEqual(
        expect.objectContaining({
          status: 'active',
          isFreeTrial: false,
          renews: true,
          trialEndsAt: null,
          nextPlan: null,
        }),
      );
    });

    it('is a free trial until the plan is first charged, and says when', async () => {
      const firstCharge = new Date(Date.now() + 20 * DAY);
      subscriptionRepo.find.mockReturnValueOnce([
        {
          planId: 'plan-1',
          status: SubscriptionStatus.ACTIVE,
          isTrial: true,
          expiresAt: firstCharge,
        },
      ]);

      await expect(statusOf({})).resolves.toEqual(
        expect.objectContaining({
          status: 'trial',
          isFreeTrial: true,
          plan: expect.objectContaining({ id: 'plan-1' }) as object,
          endsAt: firstCharge,
          trialEndsAt: firstCharge,
        }),
      );
    });

    it('shows the plan still running during a switch, and the next one', async () => {
      const switchAt = new Date(Date.now() + 10 * DAY);
      subscriptionRepo.find.mockReturnValueOnce([
        // Newest first: the yearly plan switched to, then the monthly one
        {
          planId: 'plan-2',
          status: SubscriptionStatus.ACTIVE,
          expiresAt: switchAt,
        },
        {
          planId: 'plan-1',
          status: SubscriptionStatus.NON_RENEWING,
          expiresAt: switchAt,
        },
      ]);

      await expect(statusOf({})).resolves.toEqual(
        expect.objectContaining({
          status: 'active',
          plan: expect.objectContaining({ id: 'plan-1' }) as object,
          endsAt: switchAt,
          renews: false,
          nextPlan: {
            plan: expect.objectContaining({ id: 'plan-2' }) as object,
            startsAt: switchAt,
          },
        }),
      );
    });

    it('is canceled after cancelling the free trial', async () => {
      await expect(
        statusOf({
          trialCancelled: true,
          trialEndsAt: new Date(Date.now() + 5 * DAY),
          hasActiveSubscription: false,
        }),
      ).resolves.toEqual(
        expect.objectContaining({
          status: 'canceled',
          isOnExplore: false,
        }),
      );
    });

    // The plan that ended, and when, so the app can say so
    it('keeps the plan and end date once a plan expired', async () => {
      const endedAt = new Date('2026-11-22T11:09:00.000Z');
      subscriptionRepo.findOne.mockReturnValue({
        planId: 'plan-2',
        status: SubscriptionStatus.EXPIRED,
        expiresAt: endedAt,
      });

      await expect(
        statusOf({
          createdAt: new Date(Date.now() - 400 * DAY),
          hasActiveSubscription: false,
        }),
      ).resolves.toEqual(
        expect.objectContaining({
          status: 'expired',
          isFreeTrial: false,
          renews: false,
          isOnExplore: false,
          endsAt: endedAt,
          plan: PLANS[1],
        }),
      );
    });

    it('keeps the plan and end date of a cancelled plan', async () => {
      const endedAt = new Date('2026-12-01T09:00:00.000Z');
      subscriptionRepo.findOne.mockReturnValue({
        planId: 'plan-1',
        status: SubscriptionStatus.CANCELLED,
        expiresAt: endedAt,
      });

      await expect(
        statusOf({
          createdAt: new Date(Date.now() - 60 * DAY),
          hasActiveSubscription: false,
        }),
      ).resolves.toEqual(
        expect.objectContaining({
          status: 'canceled',
          endsAt: endedAt,
          plan: PLANS[0],
        }),
      );
    });

    it('is expired once the free month ran out', async () => {
      await expect(
        statusOf({
          createdAt: new Date(Date.now() - 40 * DAY),
          hasActiveSubscription: false,
        }),
      ).resolves.toEqual(
        expect.objectContaining({
          status: 'expired',
          nextPlan: null,
          plan: null,
          // When the free month ended
          endsAt: expect.any(Date) as Date,
        }),
      );
    });
  });
});
