import { AxiosError, AxiosHeaders } from 'axios';

import { Subscription } from './entities/subscription.entity';
import { SubscriptionStatus } from './enums/subscription-status.enum';
import {
  RENEWAL_GRACE_MS,
  SubscriptionExpirySweep,
} from './subscription-expiry.sweep';

jest.mock('src/service-store/store-visibility', () => ({
  syncStoreVisibility: jest.fn(),
}));
jest.mock('utils/paystack', () => ({ fetchPaystackSubscription: jest.fn() }));

import { syncStoreVisibility } from 'src/service-store/store-visibility';
import { fetchPaystackSubscription } from 'utils/paystack';

const paystack = fetchPaystackSubscription as jest.Mock;

describe('SubscriptionExpirySweep', () => {
  const now = new Date('2026-12-15T12:00:00Z');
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

  const overdue = {
    id: 'sub-2',
    storeId: 'store-2',
    subscriptionCode: 'SUB_2',
  };

  beforeEach(() => {
    jest.resetAllMocks();
    update.mockResolvedValue({ affected: 1 });
  });

  it('expires non-renewing plans past their end and updates the store', async () => {
    rows([{ id: 'sub-1', storeId: 'store-1' }]);

    await sweep.sweep(now);

    expect(update).toHaveBeenCalledWith(
      Subscription,
      { id: 'sub-1', status: SubscriptionStatus.NON_RENEWING },
      { status: SubscriptionStatus.EXPIRED },
    );
    expect(syncStoreVisibility).toHaveBeenCalledWith(manager, 'store-1');
    expect(paystack).not.toHaveBeenCalled();
  });

  it('looks at active plans only once a day past their end', async () => {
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

  it('expires an active plan Paystack has stopped (the 22 Nov stores)', async () => {
    rows([], [overdue]);
    paystack.mockResolvedValue({
      status: 'complete',
      next_payment_date: null,
    });

    await sweep.sweep(now);

    expect(paystack).toHaveBeenCalledWith('SUB_2');
    expect(update).toHaveBeenCalledWith(
      Subscription,
      { id: 'sub-2', status: SubscriptionStatus.ACTIVE },
      { status: SubscriptionStatus.EXPIRED },
    );
    expect(syncStoreVisibility).toHaveBeenCalledWith(manager, 'store-2');
  });

  it('expires an active plan Paystack never heard of', async () => {
    rows([], [overdue]);
    paystack.mockRejectedValue(
      new AxiosError('Not found', '404', undefined, undefined, {
        status: 404,
        statusText: 'Not Found',
        headers: {},
        config: { headers: new AxiosHeaders() },
        data: {},
      }),
    );

    await sweep.sweep(now);

    expect(update).toHaveBeenCalledWith(
      Subscription,
      { id: 'sub-2', status: SubscriptionStatus.ACTIVE },
      { status: SubscriptionStatus.EXPIRED },
    );
  });

  it('expires an active plan that never got a Paystack code', async () => {
    rows([], [{ ...overdue, subscriptionCode: null }]);

    await sweep.sweep(now);

    expect(paystack).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith(
      Subscription,
      { id: 'sub-2', status: SubscriptionStatus.ACTIVE },
      { status: SubscriptionStatus.EXPIRED },
    );
  });

  it('moves the end on when Paystack renewed the plan without telling us', async () => {
    rows([], [overdue]);
    paystack.mockResolvedValue({
      status: 'active',
      next_payment_date: '2027-11-22T11:09:00.000Z',
    });

    await sweep.sweep(now);

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(
      Subscription,
      { id: 'sub-2', status: SubscriptionStatus.ACTIVE },
      { expiresAt: new Date('2027-11-22T11:09:00.000Z') },
    );
    expect(syncStoreVisibility).not.toHaveBeenCalled();
  });

  it('pauses a plan whose renewal Paystack is still retrying', async () => {
    rows([], [overdue]);
    paystack.mockResolvedValue({
      status: 'attention',
      next_payment_date: '2026-11-22T11:09:00.000Z',
    });

    await sweep.sweep(now);

    expect(update).toHaveBeenCalledWith(
      Subscription,
      { id: 'sub-2', status: SubscriptionStatus.ACTIVE },
      { status: SubscriptionStatus.INACTIVE },
    );
    expect(syncStoreVisibility).toHaveBeenCalledWith(manager, 'store-2');
  });

  it('leaves the plan for the next run when Paystack is unreachable', async () => {
    rows([], [overdue]);
    paystack.mockRejectedValue(new Error('ETIMEDOUT'));

    await sweep.sweep(now);

    expect(update).not.toHaveBeenCalled();
  });

  it("doesn't touch the store when a late webhook changed the plan first", async () => {
    rows([], [overdue]);
    paystack.mockResolvedValue({ status: 'complete' });
    update.mockResolvedValue({ affected: 0 });

    await sweep.sweep(now);

    expect(syncStoreVisibility).not.toHaveBeenCalled();
  });
});
