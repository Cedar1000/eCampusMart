import { Subscription } from './entities/subscription.entity';
import { SubscriptionStatus } from './enums/subscription-status.enum';
import {
  RENEWAL_GRACE_MS,
  SubscriptionExpirySweep,
} from './subscription-expiry.sweep';

jest.mock('src/service-store/store-visibility', () => ({
  syncStoreVisibility: jest.fn(),
}));
jest.mock('utils/paystack', () => ({
  disablePaystackSubscription: jest.fn(),
}));

import { syncStoreVisibility } from 'src/service-store/store-visibility';
import { disablePaystackSubscription } from 'utils/paystack';

const disable = disablePaystackSubscription as jest.Mock;

describe('SubscriptionExpirySweep', () => {
  const now = new Date('2026-12-17T12:00:00Z');
  const update = jest.fn();
  const find = jest.fn();
  const manager = { find, update };
  const sweep = new SubscriptionExpirySweep({
    manager,
    transaction: (run: (m: typeof manager) => unknown) => run(manager),
  } as never);

  // The non-renewing query, then the overdue active one
  const rows = (nonRenewing: object[], overdue: object[] = []) =>
    find.mockResolvedValueOnce(nonRenewing).mockResolvedValueOnce(overdue);

  // The 22 Nov stores: a plan, or a trial rolling into the yearly plan, that
  // no payment renewed
  const overdue = {
    id: 'sub-2',
    storeId: 'store-2',
    subscriptionCode: 'SUB_2',
    emailToken: 'tok_2',
  };

  const expiredFrom = (id: string, from: SubscriptionStatus) =>
    expect(update).toHaveBeenCalledWith(
      Subscription,
      { id, status: from },
      { status: SubscriptionStatus.EXPIRED },
    );

  beforeEach(() => {
    jest.resetAllMocks();
    update.mockResolvedValue({ affected: 1 });
  });

  it('expires non-renewing plans past their end and updates the store', async () => {
    rows([{ id: 'sub-1', storeId: 'store-1' }]);

    await sweep.sweep(now);

    expiredFrom('sub-1', SubscriptionStatus.NON_RENEWING);
    expect(syncStoreVisibility).toHaveBeenCalledWith(manager, 'store-1');
    expect(disable).not.toHaveBeenCalled();
  });

  it('looks at active plans and trials once a day past their end', async () => {
    rows([]);

    await sweep.sweep(now);

    const [, [, { where }]] = find.mock.calls as [
      unknown,
      [unknown, { where: { status: string; expiresAt: { value: Date } } }],
    ];
    expect(where.status).toBe(SubscriptionStatus.ACTIVE);
    expect(where.expiresAt.value).toEqual(
      new Date(now.getTime() - RENEWAL_GRACE_MS),
    );
  });

  it('expires an active plan or trial that ended without a payment, and stops its billing', async () => {
    rows([], [overdue]);

    await sweep.sweep(now);

    expiredFrom('sub-2', SubscriptionStatus.ACTIVE);
    expect(syncStoreVisibility).toHaveBeenCalledWith(manager, 'store-2');
    expect(disable).toHaveBeenCalledWith('SUB_2', 'tok_2');
  });

  // Only a renewal Paystack actually charged moves the end on
  it('never moves the end date', async () => {
    rows([{ id: 'sub-1', storeId: 'store-1' }], [overdue]);

    await sweep.sweep(now);

    for (const [, , values] of update.mock.calls as [
      unknown,
      unknown,
      object,
    ][]) {
      expect(values).toEqual({ status: SubscriptionStatus.EXPIRED });
    }
  });

  it('expires a plan that never got a Paystack code', async () => {
    rows([], [{ ...overdue, subscriptionCode: null, emailToken: null }]);

    await sweep.sweep(now);

    expiredFrom('sub-2', SubscriptionStatus.ACTIVE);
    expect(disable).not.toHaveBeenCalled();
  });

  it('still expires the plan when Paystack refuses to stop it', async () => {
    rows([], [overdue, { ...overdue, id: 'sub-3', storeId: 'store-3' }]);
    disable.mockRejectedValueOnce(new Error('Subscription already inactive'));

    await sweep.sweep(now);

    expiredFrom('sub-2', SubscriptionStatus.ACTIVE);
    expiredFrom('sub-3', SubscriptionStatus.ACTIVE);
    expect(disable).toHaveBeenCalledTimes(2);
  });

  it('leaves a plan alone when a late webhook changed it first', async () => {
    rows([], [overdue]);
    update.mockResolvedValue({ affected: 0 });

    await sweep.sweep(now);

    expect(syncStoreVisibility).not.toHaveBeenCalled();
    expect(disable).not.toHaveBeenCalled();
  });
});
