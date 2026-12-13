import { Campus } from 'src/campus/entities/campus.entity';
import { NotificationType } from 'src/notification/entities/notification.entity';
import { Subscription } from 'src/subscription/entities/subscription.entity';
import { SubscriptionStatus } from 'src/subscription/enums/subscription-status.enum';
import { PlanType } from 'src/subscription-plan/enums/plan-type.enum';
import { SubscriptionWebhookService } from './subscription-webhook.service';

jest.mock('utils/sendEmail', () =>
  jest.requireActual<object>('src/emails/send-email.mock'),
);
import sendEmail from 'utils/sendEmail';

type Sent = { to: string; subject: string; html: string; text: string };
const sent = () =>
  (sendEmail as unknown as jest.Mock).mock.calls.map(([e]: [Sent]) => e);

// notify() is what runs after each subscription event: push, in-app
// notification and email
describe('subscription success email and push', () => {
  const push = { send: jest.fn() };
  const notifications = { create: jest.fn() };

  const service = new SubscriptionWebhookService(
    { findOne: jest.fn() } as never,
    {
      findOne: () => ({ id: 'u1', email: 'ada@b.com', firstName: 'Ada' }),
    } as never,
    {
      findOne: () => ({
        id: 's1',
        name: "Daniel's Plug",
        logo: 'https://cdn.example.com/logo.png',
        campusId: 'c1',
        description: 'Fresh parfait and small chops.',
      }),
    } as never,
    {
      manager: {
        findOne: (entity: unknown) =>
          entity === Campus
            ? { name: 'University of Lagos' }
            : { type: PlanType.MONTHLY },
      },
    } as never,
    push as never,
    notifications as never,
  );

  const notify = (event: string, subscription: Partial<Subscription>) =>
    (
      service as unknown as {
        notify: (e: string, s: Partial<Subscription>) => Promise<void>;
      }
    ).notify(event, {
      userId: 'u1',
      storeId: 's1',
      planId: 'p1',
      amount: 90000,
      expiresAt: new Date('2026-11-13T12:00:00Z'),
      ...subscription,
    });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('sends the designed email, a push and a notification for a paid subscription', async () => {
    await notify('charge.success', {
      isTrial: false,
      status: SubscriptionStatus.ACTIVE,
    });

    expect(push.send).toHaveBeenCalledWith(['u1'], {
      title: 'Subscription payment received',
      body: expect.stringContaining("Daniel's Plug") as string,
      data: {
        type: 'subscription-updated',
        storeId: 's1',
        status: SubscriptionStatus.ACTIVE,
      },
    });
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'u1',
        type: NotificationType.SUBSCRIPTION_UPDATED,
      }),
    );

    const [email] = sent();
    expect(email.to).toBe('ada@b.com');
    expect(email.text).toContain('Subscription successful');
    expect(email.text).toContain('Hi Ada');
    expect(email.text).toContain('Monthly plan');
    expect(email.text).toContain('₦900 per month');
    expect(email.text).toContain("Daniel's Plug");
    expect(email.text).toContain('University of Lagos');
    expect(email.text).toContain('Fresh parfait and small chops.');
    expect(email.html).toContain('src="https://cdn.example.com/logo.png"');
    expect(email.html).toContain('src="cid:subscription-hero.jpg"');
  });

  it('sends the renewal version, with a push, when a renewal is paid', async () => {
    await notify('invoice.update', { status: SubscriptionStatus.ACTIVE });

    expect(push.send).toHaveBeenCalledWith(
      ['u1'],
      expect.objectContaining({ title: 'Subscription renewed' }),
    );
    const [email] = sent();
    expect(email.subject).toBe('Subscription renewed');
    expect(email.text).toContain('Subscription renewed');
    expect(email.text).toContain('until 13 November 2026');
  });

  it('keeps the plain notice, still with a push, for a free-month sign-up', async () => {
    await notify('charge.success', {
      isTrial: true,
      status: SubscriptionStatus.ACTIVE,
    });

    expect(push.send).toHaveBeenCalledWith(
      ['u1'],
      expect.objectContaining({ title: 'Subscription set up' }),
    );
    const [email] = sent();
    expect(email.text).not.toContain('Payment summary');
    expect(email.text).toContain('free month');
  });

  it.each(['invoice.update', 'invoice.payment_failed'])(
    'sends the renewal issue email, with a push, when %s says the renewal failed',
    async (event) => {
      await notify(event, { status: SubscriptionStatus.INACTIVE });

      expect(push.send).toHaveBeenCalledWith(
        ['u1'],
        expect.objectContaining({
          title: 'Subscription renewal failed',
          data: expect.objectContaining({
            type: 'subscription-updated',
            status: SubscriptionStatus.INACTIVE,
          }) as object,
        }),
      );
      expect(notifications.create).toHaveBeenCalled();

      const [email] = sent();
      expect(email.subject).toBe('Subscription renewal failed');
      expect(email.text).toContain('Action needed');
      expect(email.text).toContain('Issue with your subscription renewal');
      expect(email.text).toContain(
        "we couldn't renew your Daniel's Plug subscription because your payment of ₦900 didn't go through",
      );
      // Paystack retries the card a few times before it cancels
      expect(email.text).toContain("We'll try your card again");
      expect(email.text).toContain(
        "We'll try to charge ₦900 a few more times over the next few days",
      );
      expect(email.text).toContain(
        'If every attempt fails, the subscription will be cancelled',
      );
      expect(email.text).toContain('Your services are paused');
      expect(email.text).toContain(
        "They're listed again as soon as a payment goes through",
      );
      // There's no endpoint to change the card
      expect(email.text).not.toContain('update your payment method');
      expect(email.html).toContain('src="cid:renewal-issue-hero.jpg"');
    },
  );

  it('keeps the plain notice for a failed first payment', async () => {
    await notify('charge.failed', { status: SubscriptionStatus.FAILED });

    const [email] = sent();
    expect(email.subject).toBe('Subscription payment failed');
    expect(email.text).not.toContain('Action needed');
  });
});
