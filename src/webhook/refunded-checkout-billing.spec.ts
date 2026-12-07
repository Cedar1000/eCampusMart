import { SubscriptionStatus } from 'src/subscription/enums/subscription-status.enum';
import * as paystack from 'utils/paystack';

import { SubscriptionWebhookService } from './subscription-webhook.service';

jest.mock('utils/paystack', () => ({
  disablePaystackSubscription: jest.fn(),
  listPaystackSubscriptions: jest.fn(),
  refundPaystackTransaction: jest.fn(),
  createPaystackSubscription: jest.fn(),
}));

const disable = paystack.disablePaystackSubscription as jest.Mock;
const list = paystack.listPaystackSubscriptions as jest.Mock;

type Row = {
  reference: string;
  status: SubscriptionStatus;
  subscriptionCode?: string;
  emailToken?: string;
  userId: string;
  paystackId: string;
};

const service = (rows: Row[]) => {
  const repo = {
    // Only the queries these methods make: a paid row using a code, and the
    // customer's paid or pending checkouts for the plan
    exists: jest.fn(({ where }: { where: { subscriptionCode: string } }) =>
      rows.some(
        (row) =>
          row.subscriptionCode === where.subscriptionCode &&
          [SubscriptionStatus.ACTIVE, SubscriptionStatus.NON_RENEWING].includes(
            row.status,
          ),
      ),
    ),
    find: jest.fn(() =>
      rows.filter((row) =>
        [
          SubscriptionStatus.ACTIVE,
          SubscriptionStatus.NON_RENEWING,
          SubscriptionStatus.PENDING,
        ].includes(row.status),
      ),
    ),
  };
  return new SubscriptionWebhookService(
    repo as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  ) as unknown as {
    disableRefundedCheckoutBilling: (row: Row) => Promise<void>;
    disableUnusedPlanBilling: (row: Row, data: object) => Promise<void>;
  };
};

const row = (reference: string, status: SubscriptionStatus, code?: string) => ({
  reference,
  status,
  subscriptionCode: code,
  emailToken: code && `tok_${code}`,
  userId: 'user-1',
  paystackId: 'PLN_monthly',
});
const charge = { customer: { id: 1 }, plan: { id: 7 } };

beforeEach(() => jest.clearAllMocks());

describe("a refunded checkout's Paystack subscription", () => {
  it('is disabled when no paid plan uses it', async () => {
    const refunded = row('B', SubscriptionStatus.REFUNDING, 'SUB_A');

    await service([
      row('A', SubscriptionStatus.ACTIVE, 'SUB_B'),
      refunded,
    ]).disableRefundedCheckoutBilling(refunded);

    expect(disable).toHaveBeenCalledWith('SUB_A', 'tok_SUB_A');
  });

  it("is never the store's running plan", async () => {
    const refunded = row('B', SubscriptionStatus.REFUNDING, 'SUB_A');

    await service([
      row('A', SubscriptionStatus.ACTIVE, 'SUB_A'),
      refunded,
    ]).disableRefundedCheckoutBilling(refunded);

    expect(disable).not.toHaveBeenCalled();
  });
});

describe("the customer's other subscriptions on the plan", () => {
  it('are disabled when no checkout uses them', async () => {
    list.mockResolvedValue([
      {
        subscription_code: 'SUB_A',
        email_token: 'tok_SUB_A',
        status: 'active',
      },
      {
        subscription_code: 'SUB_B',
        email_token: 'tok_SUB_B',
        status: 'active',
      },
    ]);
    const refunded = row('A', SubscriptionStatus.REFUNDING);

    await service([
      row('B', SubscriptionStatus.ACTIVE, 'SUB_B'),
      refunded,
    ]).disableUnusedPlanBilling(refunded, charge);

    expect(disable).toHaveBeenCalledTimes(1);
    expect(disable).toHaveBeenCalledWith('SUB_A', 'tok_SUB_A');
  });

  it("keep one for a paid plan whose code hasn't arrived yet", async () => {
    list.mockResolvedValue([
      {
        subscription_code: 'SUB_A',
        email_token: 'tok_SUB_A',
        status: 'active',
      },
      {
        subscription_code: 'SUB_B',
        email_token: 'tok_SUB_B',
        status: 'active',
      },
    ]);
    const refunded = row('B', SubscriptionStatus.REFUNDING);

    await service([
      row('A', SubscriptionStatus.ACTIVE),
      refunded,
    ]).disableUnusedPlanBilling(refunded, charge);

    // One of the two keeps billing for the plan: they're identical
    expect(disable).toHaveBeenCalledTimes(1);
  });

  it('leave ones already disabled alone', async () => {
    list.mockResolvedValue([
      {
        subscription_code: 'SUB_A',
        email_token: 'tok_SUB_A',
        status: 'complete',
      },
      {
        subscription_code: 'SUB_B',
        email_token: 'tok_SUB_B',
        status: 'active',
      },
    ]);
    const refunded = row('A', SubscriptionStatus.REFUNDING);

    await service([
      row('B', SubscriptionStatus.ACTIVE, 'SUB_B'),
      refunded,
    ]).disableUnusedPlanBilling(refunded, charge);

    expect(disable).not.toHaveBeenCalled();
  });

  it("don't stop the refund when Paystack can't be reached", async () => {
    list.mockRejectedValue(new Error('Paystack 503'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(
      service([]).disableUnusedPlanBilling(
        row('A', SubscriptionStatus.REFUNDING),
        charge,
      ),
    ).resolves.toBeUndefined();
  });
});
