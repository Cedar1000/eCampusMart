import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import { createHmac } from 'crypto';
import { DataSource } from 'typeorm';
import sendEmail from 'utils/sendEmail';
import {
  createPaystackSubscription,
  disablePaystackSubscription,
  refundPaystackTransaction,
} from 'utils/paystack';
import { User } from 'src/auth/entities/user.entity';
import { Service } from 'src/service/entities/service.entity';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { Subscription } from 'src/subscription/entities/subscription.entity';
import {
  SubscriptionRefundStatus,
  SubscriptionStatus,
} from 'src/subscription/enums/subscription-status.enum';
import { Transaction } from 'src/transaction/entities/transaction.entity';
import { SubscriptionWebhookService } from './subscription-webhook.service';
import { PushService } from 'src/notification/push.service';
import { NotificationType } from 'src/notification/entities/notification.entity';
import { NotificationService } from 'src/notification/notification.service';
import { WalletWebhookService } from './wallet-webhook.service';
import { WebhookService } from './webhook.service';
import { getQueueToken } from '@nestjs/bullmq';
import { PAYMENT_QUE } from './webhook.constants';

jest.mock('utils/sendEmail', () =>
  jest.requireActual('src/emails/send-email.mock'),
);
jest.mock('utils/paystack');

const SECRET = 'sk_test';

// Emails go out after the webhook is acknowledged
const flush = () => new Promise((resolve) => setImmediate(resolve));

describe('WebhookService', () => {
  const push = { send: jest.fn() };
  const notifications = { create: jest.fn() };
  let service: WebhookService;
  let subscription: Partial<Subscription>;
  let rows: Partial<Subscription>[];
  let storeExists: boolean;
  let manager: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    exists: jest.Mock;
    update: jest.Mock;
  };

  const send = (event: string, data: Record<string, unknown>) => {
    const rawBody = Buffer.from(JSON.stringify({ event, data }));

    return service.handlePaystackWebhook({
      signature: createHmac('sha512', SECRET).update(rawBody).digest('hex'),
      payload: { event, data },
      rawBody,
    });
  };

  beforeEach(async () => {
    subscription = {
      storeId: 'store-1',
      userId: 'user-1',
      amount: 500000,
      status: SubscriptionStatus.PENDING,
      expiresAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    jest.mocked(sendEmail).mockReset();
    push.send.mockReset();
    notifications.create.mockReset();
    rows = [subscription];
    storeExists = true;

    manager = {
      findOne: jest.fn((entity: unknown) =>
        entity === Subscription ? subscription : { id: 'user-1' },
      ),
      create: jest.fn((_entity: unknown, row: Partial<Subscription>) => row),
      save: jest.fn((row: Partial<Subscription>) => {
        if (!rows.includes(row)) rows.push(row);
        return row;
      }),
      exists: jest.fn(
        (
          entity: unknown,
          {
            where,
          }: { where: { reference?: string; status?: { value: string[] } } },
        ) =>
          entity === ServiceStore
            ? storeExists
            : rows.some((row) =>
                where.reference
                  ? row.reference === where.reference
                  : where.status?.value.includes(row.status as string),
              ),
      ),
      update: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WebhookService,
        WalletWebhookService,
        SubscriptionWebhookService,
        { provide: PushService, useValue: push },
        { provide: NotificationService, useValue: notifications },
        {
          provide: getRepositoryToken(Transaction),
          useValue: {},
        },
        {
          provide: getRepositoryToken(Subscription),
          useValue: {
            findOne: jest.fn(() => subscription),
            save: jest.fn(),
          },
        },
        {
          provide: getRepositoryToken(User),
          useValue: {
            findOne: jest.fn(() => ({
              id: 'user-1',
              email: 'a@b.com',
              firstName: 'Ada',
            })),
          },
        },
        {
          provide: getRepositoryToken(ServiceStore),
          useValue: { findOne: jest.fn(() => ({ name: 'Ada Cuts' })) },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn(() => SECRET) },
        },
        {
          provide: getQueueToken(PAYMENT_QUE),
          // Runs the job straight away, like the worker would
          useValue: {
            add: jest.fn(
              (
                _name: string,
                job: { event: string; data: Record<string, unknown> },
              ) => service.processEvent(job.event, job.data),
            ),
          },
        },
        {
          provide: DataSource,
          useValue: {
            manager,
            transaction: jest.fn((run: (m: typeof manager) => unknown) =>
              run(manager),
            ),
          },
        },
      ],
    }).compile();

    service = module.get<WebhookService>(WebhookService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('activates a subscription on its first charge', async () => {
    await send('charge.success', {
      reference: 'ref-1',
      amount: 500000,
      metadata: { description: 'store-subscription' },
    });

    expect(subscription.status).toBe(SubscriptionStatus.ACTIVE);
    expect(manager.update).toHaveBeenCalledWith(ServiceStore, 'store-1', {
      hasActiveSubscription: true,
    });
    expect(manager.update).toHaveBeenCalledWith(
      Service,
      { storeId: 'store-1' },
      { isActive: true },
    );
  });

  it('does not activate a subscription when the amount paid is wrong', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    await send('charge.success', {
      reference: 'ref-1',
      amount: 100,
      metadata: { description: 'store-subscription' },
    });

    expect(subscription.status).toBe(SubscriptionStatus.PENDING);
  });

  it('ends the free plan when a plan paid during it is activated', async () => {
    await send('charge.success', {
      reference: 'ref-1',
      amount: 500000,
      metadata: { description: 'store-subscription' },
    });

    expect(subscription.status).toBe(SubscriptionStatus.ACTIVE);
    expect(manager.update).toHaveBeenCalledWith(ServiceStore, 'store-1', {
      trialEndsAt: expect.any(Date) as Date,
    });
  });

  it('keeps the free month for an older plan whose billing starts when it ends', async () => {
    Object.assign(subscription, { isTrial: true, paystackId: 'PLN_1' });
    jest.mocked(createPaystackSubscription).mockResolvedValue({
      subscription_code: 'SUB_1',
      email_token: 'TOKEN_1',
    });

    await send('charge.success', {
      reference: 'ref-1',
      metadata: { description: 'store-subscription' },
      customer: { customer_code: 'CUS_1' },
      authorization: { authorization_code: 'AUTH_1', reusable: true },
    });

    expect(manager.update).not.toHaveBeenCalledWith(ServiceStore, 'store-1', {
      trialEndsAt: expect.any(Date) as Date,
    });
  });

  describe('store deleted before the checkout was paid', () => {
    beforeEach(() => {
      storeExists = false;
      subscription.status = SubscriptionStatus.FAILED;
      jest.mocked(refundPaystackTransaction).mockReset();
      jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    it('refunds the payment and activates nothing', async () => {
      await send('charge.success', {
        reference: 'ref-1',
        amount: 500000,
        metadata: { description: 'store-subscription' },
      });

      expect(subscription.status).toBe(SubscriptionStatus.FAILED);
      expect(manager.save).not.toHaveBeenCalled();
      expect(refundPaystackTransaction).toHaveBeenCalledWith('ref-1');
    });

    it('still acknowledges the webhook when the refund fails', async () => {
      jest
        .mocked(refundPaystackTransaction)
        .mockRejectedValue(new Error('down'));

      await expect(
        send('charge.success', {
          reference: 'ref-1',
          metadata: { description: 'store-subscription' },
        }),
      ).resolves.toEqual({ status: true, message: 'Webhook received' });
    });
  });

  describe('trial card check', () => {
    const charge = (reusable: boolean) =>
      send('charge.success', {
        reference: 'ref-1',
        metadata: { description: 'store-subscription' },
        customer: { customer_code: 'CUS_1' },
        authorization: { authorization_code: 'AUTH_1', reusable },
      });

    beforeEach(() => {
      Object.assign(subscription, { isTrial: true, paystackId: 'PLN_1' });
      jest.mocked(createPaystackSubscription).mockReset();
      jest.mocked(refundPaystackTransaction).mockReset();
    });

    it("starts billing on Paystack when the store's free month ends and refunds the check", async () => {
      // Set at checkout to the end of the store's free month
      const freeMonthEnd = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
      subscription.expiresAt = freeMonthEnd;

      await charge(true);

      const startDate = new Date(
        jest.mocked(createPaystackSubscription).mock.calls[0][0].start_date,
      );

      expect(createPaystackSubscription).toHaveBeenCalledWith(
        expect.objectContaining({
          customer: 'CUS_1',
          plan: 'PLN_1',
          authorization: 'AUTH_1',
        }),
      );
      expect(startDate).toEqual(freeMonthEnd);
      expect(subscription.expiresAt).toEqual(startDate);
      expect(subscription.status).toBe(SubscriptionStatus.ACTIVE);
      expect(refundPaystackTransaction).toHaveBeenCalledWith('ref-1');
    });

    it('starts billing in the future when the free month ended before payment', async () => {
      subscription.expiresAt = new Date(Date.now() - 60 * 1000);

      await charge(true);

      const startDate = new Date(
        jest.mocked(createPaystackSubscription).mock.calls[0][0].start_date,
      );

      expect(startDate.getTime()).toBeGreaterThan(Date.now() + 59 * 60 * 1000);
    });

    it('fails, so Paystack retries, when the card cannot be charged again', async () => {
      await expect(charge(false)).rejects.toThrow();

      expect(createPaystackSubscription).not.toHaveBeenCalled();
      expect(refundPaystackTransaction).not.toHaveBeenCalled();
    });
  });

  it('still activates a paid checkout that a newer one replaced', async () => {
    subscription.status = SubscriptionStatus.EXPIRED;

    await send('charge.success', {
      reference: 'ref-1',
      amount: 500000,
      metadata: { description: 'store-subscription' },
    });

    expect(subscription.status).toBe(SubscriptionStatus.ACTIVE);
  });

  it('refunds a replaced checkout paid after the store’s plan started', async () => {
    subscription.status = SubscriptionStatus.EXPIRED;
    rows.push({ storeId: 'store-1', status: SubscriptionStatus.ACTIVE });
    jest.mocked(refundPaystackTransaction).mockReset();
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    await send('charge.success', {
      reference: 'ref-1',
      amount: 500000,
      metadata: { description: 'store-subscription' },
    });

    expect(subscription.status).toBe(SubscriptionStatus.FAILED);
    expect(refundPaystackTransaction).toHaveBeenCalledWith('ref-1');
  });

  it('ignores a charge for a period that already ended', async () => {
    Object.assign(subscription, {
      status: SubscriptionStatus.EXPIRED,
      subscriptionCode: 'SUB_1',
    });

    await send('charge.success', {
      reference: 'ref-1',
      metadata: { description: 'store-subscription' },
    });

    expect(subscription.status).toBe(SubscriptionStatus.EXPIRED);
  });

  it('ignores renewal charges, which carry a plan but no metadata', async () => {
    manager.findOne.mockReturnValue(null);

    await send('charge.success', {
      reference: 'ref-2',
      plan: { plan_code: 'PLN_1' },
    });

    expect(manager.save).not.toHaveBeenCalled();
  });

  it('links the Paystack subscription on subscription.create', async () => {
    manager.findOne.mockImplementation(
      (entity: unknown, options: { where: Record<string, unknown> }) => {
        if (entity !== Subscription) return { id: 'user-1' };
        return typeof options.where.subscriptionCode === 'string'
          ? null
          : subscription;
      },
    );

    await send('subscription.create', {
      subscription_code: 'SUB_1',
      email_token: 'token',
      next_payment_date: '2026-11-13T00:00:00.000Z',
      plan: { plan_code: 'PLN_1' },
      customer: { email: 'a@b.com' },
    });

    expect(subscription).toMatchObject({
      status: SubscriptionStatus.ACTIVE,
      subscriptionCode: 'SUB_1',
      emailToken: 'token',
      expiresAt: new Date('2026-11-13T00:00:00.000Z'),
    });
  });

  describe('paid invoice.update', () => {
    const renewal = {
      paid: true,
      subscription: {
        subscription_code: 'SUB_1',
        next_payment_date: '2026-12-13T00:00:00.000Z',
      },
      transaction: { reference: 'renewal-ref' },
    };

    beforeEach(() => {
      Object.assign(subscription, {
        userId: 'user-1',
        planId: 'plan-1',
        paystackId: 'PLN_1',
        amount: 5000,
        reference: 'ref-1',
        subscriptionCode: 'SUB_1',
        emailToken: 'token',
        status: SubscriptionStatus.ACTIVE,
      });
    });

    it('expires the previous subscription and creates the next one', async () => {
      await send('invoice.update', renewal);

      expect(subscription.status).toBe(SubscriptionStatus.EXPIRED);
      expect(rows).toHaveLength(2);
      expect(rows[1]).toEqual({
        userId: 'user-1',
        planId: 'plan-1',
        storeId: 'store-1',
        paystackId: 'PLN_1',
        amount: 5000,
        subscriptionCode: 'SUB_1',
        emailToken: 'token',
        reference: 'renewal-ref',
        status: SubscriptionStatus.ACTIVE,
        expiresAt: new Date('2026-12-13T00:00:00.000Z'),
      });
      expect(manager.update).toHaveBeenCalledWith(ServiceStore, 'store-1', {
        hasActiveSubscription: true,
      });
      expect(manager.update).toHaveBeenCalledWith(
        Service,
        { storeId: 'store-1' },
        { isActive: true },
      );
    });

    it('does not renew twice when Paystack redelivers the invoice', async () => {
      await send('invoice.update', renewal);
      manager.findOne.mockImplementation(() => rows[1]);
      await send('invoice.update', renewal);

      expect(rows).toHaveLength(2);
      expect(rows[1].status).toBe(SubscriptionStatus.ACTIVE);
    });

    describe('when the store has been deleted', () => {
      beforeEach(() => {
        storeExists = false;
        jest.mocked(refundPaystackTransaction).mockReset();
        jest.mocked(disablePaystackSubscription).mockReset();
      });

      it('refunds the charge and stops the billing instead of renewing', async () => {
        await send('invoice.update', renewal);

        expect(subscription.status).toBe(SubscriptionStatus.CANCELLED);
        expect(rows).toHaveLength(2);
        expect(rows[1]).toMatchObject({
          storeId: 'store-1',
          reference: 'renewal-ref',
          status: SubscriptionStatus.REFUNDING,
          refundStatus: SubscriptionRefundStatus.PENDING,
        });
        expect(refundPaystackTransaction).toHaveBeenCalledWith('renewal-ref');
        expect(disablePaystackSubscription).toHaveBeenCalledWith(
          'SUB_1',
          'token',
        );
        expect(manager.update).not.toHaveBeenCalledWith(
          ServiceStore,
          'store-1',
          expect.anything(),
        );
      });

      it('sends no renewal email or push', async () => {
        await send('invoice.update', renewal);
        await flush();

        expect(sendEmail).not.toHaveBeenCalled();
        expect(push.send).not.toHaveBeenCalled();
      });

      it('refunds only once when Paystack redelivers the invoice', async () => {
        await send('invoice.update', renewal);
        await send('invoice.update', renewal);

        expect(rows).toHaveLength(2);
        expect(refundPaystackTransaction).toHaveBeenCalledTimes(1);
      });
    });
  });

  it('deactivates the store when a renewal fails', async () => {
    subscription.status = SubscriptionStatus.ACTIVE;

    await send('invoice.payment_failed', {
      subscription: { subscription_code: 'SUB_1' },
    });

    expect(subscription.status).toBe(SubscriptionStatus.INACTIVE);
    expect(manager.update).toHaveBeenCalledWith(ServiceStore, 'store-1', {
      hasActiveSubscription: false,
    });
    expect(manager.update).toHaveBeenCalledWith(
      Service,
      { storeId: 'store-1' },
      { isActive: false },
    );
  });

  it('keeps the store active while a subscription is not renewing', async () => {
    await send('subscription.not_renew', { subscription_code: 'SUB_1' });

    expect(subscription.status).toBe(SubscriptionStatus.NON_RENEWING);
    expect(manager.update).toHaveBeenCalledWith(ServiceStore, 'store-1', {
      hasActiveSubscription: true,
    });
    expect(manager.update).toHaveBeenCalledWith(
      Service,
      { storeId: 'store-1' },
      { isActive: true },
    );
  });

  it.each([
    ['complete', SubscriptionStatus.EXPIRED],
    ['cancelled', SubscriptionStatus.CANCELLED],
  ])(
    'ends the subscription on subscription.disable (%s)',
    async (status, expected) => {
      await send('subscription.disable', {
        subscription_code: 'SUB_1',
        status,
      });

      expect(subscription.status).toBe(expected);
      expect(manager.update).toHaveBeenCalledWith(ServiceStore, 'store-1', {
        hasActiveSubscription: false,
      });
      expect(manager.update).toHaveBeenCalledWith(
        Service,
        { storeId: 'store-1' },
        { isActive: false },
      );
    },
  );

  // The expiry sweep stops the Paystack subscription of a plan it expired
  it.each(['cancelled', 'complete'])(
    'leaves an expired plan expired on subscription.disable (%s), without a notice',
    async (status) => {
      Object.assign(subscription, {
        status: SubscriptionStatus.EXPIRED,
        subscriptionCode: 'SUB_1',
      });

      await send('subscription.disable', {
        subscription_code: 'SUB_1',
        status,
      });
      await flush();

      expect(subscription.status).toBe(SubscriptionStatus.EXPIRED);
      expect(manager.update).not.toHaveBeenCalled();
      expect(sendEmail).not.toHaveBeenCalled();
    },
  );

  it('keeps a plan the seller cancelled until its paid period ends', async () => {
    Object.assign(subscription, {
      status: SubscriptionStatus.NON_RENEWING,
      subscriptionCode: 'SUB_1',
      expiresAt: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000),
    });

    await send('subscription.disable', {
      subscription_code: 'SUB_1',
      status: 'cancelled',
    });

    expect(subscription.status).toBe(SubscriptionStatus.NON_RENEWING);
    expect(manager.update).not.toHaveBeenCalled();
  });

  describe('when Paystack gives up on a failed renewal', () => {
    const disable = async () => {
      await send('subscription.disable', {
        subscription_code: 'SUB_1',
        status: 'cancelled',
      });
      await flush();
    };
    const sentEmails = () =>
      jest.mocked(sendEmail).mock.calls.map(([email]) => email);

    it('emails the cancellation after the renewal failed', async () => {
      Object.assign(subscription, {
        status: SubscriptionStatus.INACTIVE,
        subscriptionCode: 'SUB_1',
      });

      await disable();

      expect(subscription.status).toBe(SubscriptionStatus.CANCELLED);
      const [email] = sentEmails();
      expect(email.subject).toBe('Subscription cancelled');
      expect(email.text).toContain('Your subscription has been cancelled');
      expect(email.text).toContain(
        'we tried a few times to charge ₦5,000 to renew your Ada Cuts subscription',
      );
      expect(email.text).toContain("You won't be charged again");
      expect(push.send).toHaveBeenCalledWith(
        ['user-1'],
        expect.objectContaining({
          title: 'Subscription cancelled',
          body: expect.stringContaining('after a few attempts') as string,
        }),
      );
    });

    it('sends it once, however often Paystack repeats the event', async () => {
      Object.assign(subscription, {
        status: SubscriptionStatus.INACTIVE,
        subscriptionCode: 'SUB_1',
      });

      await disable();
      await disable();

      expect(sendEmail).toHaveBeenCalledTimes(1);
    });

    it('keeps the plain notice for a subscription that was paid up', async () => {
      Object.assign(subscription, {
        status: SubscriptionStatus.ACTIVE,
        subscriptionCode: 'SUB_1',
      });

      await disable();

      const [email] = sentEmails();
      expect(email.subject).toBe('Subscription cancelled');
      expect(email.text).not.toContain('we tried a few times');
      expect(email.text).toContain('has been cancelled and its services');
    });

    it('sends nothing when the seller already cancelled it in the app', async () => {
      Object.assign(subscription, {
        status: SubscriptionStatus.CANCELLED,
        subscriptionCode: 'SUB_1',
      });

      await disable();

      expect(sendEmail).not.toHaveBeenCalled();
    });
  });

  it('sends a reminder on invoice.create without changing anything', async () => {
    await send('invoice.create', {
      subscription: { subscription_code: 'SUB_1' },
    });
    await flush();

    expect(manager.save).not.toHaveBeenCalled();
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'Subscription renewal invoice' }),
    );
  });

  it('emails the user once an event has been processed', async () => {
    await send('subscription.not_renew', { subscription_code: 'SUB_1' });
    await flush();

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith({
      to: 'a@b.com',
      subject: 'Subscription will not renew',
      html: expect.stringContaining('Subscription will not renew') as string,
      text: expect.stringContaining('Your subscription for Ada Cuts') as string,
    });
    const [[email]] = jest.mocked(sendEmail).mock.calls as [[{ text: string }]];
    expect(email.text).toContain('Hi Ada');
  });

  it('pushes the same notice to the store owner', async () => {
    await send('subscription.not_renew', { subscription_code: 'SUB_1' });
    await flush();

    expect(push.send).toHaveBeenCalledTimes(1);
    expect(push.send).toHaveBeenCalledWith(['user-1'], {
      title: 'Subscription will not renew',
      body: expect.stringContaining('Ada Cuts') as string,
      data: expect.objectContaining({ type: 'subscription-updated' }) as object,
    });
  });

  it('saves the notice to the store owner’s notifications', async () => {
    await send('subscription.not_renew', { subscription_code: 'SUB_1' });
    await flush();

    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(notifications.create).toHaveBeenCalledWith({
      userId: 'user-1',
      type: NotificationType.SUBSCRIPTION_UPDATED,
      title: 'Subscription will not renew',
      body: expect.stringContaining('Ada Cuts') as string,
      data: {
        storeId: subscription.storeId,
        status: subscription.status,
      },
    });
  });

  it('does not email again when Paystack redelivers an event', async () => {
    await send('subscription.not_renew', { subscription_code: 'SUB_1' });
    await send('subscription.not_renew', { subscription_code: 'SUB_1' });
    await flush();

    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('still acknowledges the webhook when the email fails', async () => {
    jest.mocked(sendEmail).mockRejectedValue(new Error('smtp down'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);

    await expect(
      send('subscription.not_renew', { subscription_code: 'SUB_1' }),
    ).resolves.toEqual({ status: true, message: 'Webhook received' });
    await flush();
  });
});
