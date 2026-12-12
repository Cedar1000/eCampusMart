import { Logger } from '@nestjs/common';

import { Order } from './entities/order.entity';
import { OrderGateway } from './order.gateway';
import { NotificationType } from 'src/notification/entities/notification.entity';
import { DeliveryDurationUnit } from 'src/common/delivery-duration/delivery-duration';

jest.mock('utils/sendEmail', () =>
  jest.requireActual<object>('src/emails/send-email.mock'),
);
import sendEmail from 'utils/sendEmail';

type Sent = { to: string; subject: string; html: string; text: string };
const sentEmails = () =>
  (sendEmail as unknown as jest.Mock).mock.calls.map(([e]: [Sent]) => e);
const flush = () => new Promise((r) => setImmediate(r));

describe('OrderGateway', () => {
  const emit = jest.fn();
  const to = jest.fn(() => ({ emit }));
  const redis = { mget: jest.fn() };
  const products = {
    findOne: jest.fn(() => ({
      name: 'iphone 12',
      images: [
        { url: 'https://img/side.jpg', isCoverImage: false },
        { url: 'https://img/cover.jpg', isCoverImage: true },
      ],
    })),
    manager: {
      findOne: jest.fn(() => ({ id: 'store-1', name: 'Gadget Hub' })),
    },
  };
  const users = {
    findOne: jest.fn(() => ({ firstName: 'Ada', lastName: 'Obi' })),
  };
  const push = { send: jest.fn() };
  const notifications = { create: jest.fn() };
  const gateway = new OrderGateway(
    redis as never,
    products as never,
    users as never,
    push as never,
    notifications as never,
  );
  Object.assign(gateway, { server: { to } });

  const order = {
    id: 'order-1',
    sellerId: 'seller-1',
    buyerId: 'buyer-1',
    orderId: 'ORD-2113',
    productId: 'product-1',
    quantity: 1,
    amount: 7500050,
  } as Order;

  beforeEach(() => jest.clearAllMocks());

  it('sends order-updated to the online seller and buyer, in naira', async () => {
    redis.mget.mockResolvedValue(['socket-seller', 'socket-buyer']);

    await gateway.notify(order, 'placed');

    expect(redis.mget).toHaveBeenCalledWith('user-seller-1', 'user-buyer-1');
    expect(to.mock.calls).toEqual([['socket-seller'], ['socket-buyer']]);
    expect(emit).toHaveBeenCalledWith('order-updated', {
      action: 'placed',
      order: { ...order, amount: 75000.5 },
    });
  });

  describe('order placed email', () => {
    beforeEach(() => {
      redis.mget.mockResolvedValue([null, null]);
      users.findOne.mockImplementation(() => ({
        firstName: 'Ada',
        lastName: 'Obi',
        email: 'ada@b.com',
      }));
    });
    afterEach(() =>
      users.findOne.mockImplementation(() => ({
        firstName: 'Ada',
        lastName: 'Obi',
      })),
    );

    it('emails the buyer when they place an order', async () => {
      await gateway.notify(
        {
          ...order,
          quantity: 2,
          deliveryDuration: 3,
          deliveryDurationUnit: DeliveryDurationUnit.DAYS,
        },
        'placed',
        'buyer-1',
      );
      await flush();

      const emails = sentEmails();
      expect(emails).toHaveLength(1);
      expect(emails[0].to).toBe('ada@b.com');
      expect(emails[0].subject).toBe('Your order has been placed');
      expect(emails[0].text).toContain('Hi Ada');
      expect(emails[0].text).toContain("we've received your order ORD-2113");
      // The product, its cover photo, quantity and price
      expect(emails[0].text).toContain('iphone 12');
      expect(emails[0].text).toContain('Quantity: 2');
      expect(emails[0].text).toContain('₦75,000.50');
      expect(emails[0].html).toContain('src="https://img/cover.jpg"');
      expect(emails[0].text).toContain('View order');
      expect(emails[0].text).toContain('you have 3 days to collect');
      expect(emails[0].text).toContain('Meet in an open place');
      expect(emails[0].text).toContain('Leave the seller a review');
      expect(emails[0].text).not.toContain('24 hours');
    });

    it('links the button to the order in the app when APP_LINK_URL is set', async () => {
      process.env.APP_LINK_URL = 'https://app.ecampusmart.com/';
      try {
        await gateway.notify(order, 'placed', 'buyer-1');
        await flush();
      } finally {
        delete process.env.APP_LINK_URL;
      }

      expect(sentEmails()[0].html).toContain(
        'href="https://app.ecampusmart.com/orders/order-1"',
      );
    });

    it('says 1 hour, not 1 hours', async () => {
      await gateway.notify(
        {
          ...order,
          deliveryDuration: 1,
          deliveryDurationUnit: DeliveryDurationUnit.HOURS,
        },
        'placed',
        'buyer-1',
      );
      await flush();

      expect(sentEmails()[0].text).toContain('you have 1 hour to collect');
    });

    it.each(['accepted', 'declined', 'completed', 'expired'] as const)(
      "doesn't send it when an order is %s",
      async (action) => {
        await gateway.notify(order, action, 'seller-1');
        await flush();

        expect(sentEmails()).toHaveLength(0);
      },
    );

    it.each([
      ['seller', 'the seller cancelled your order ORD-2113 before handover.'],
      ['buyer', "you cancelled your order ORD-2113. This confirms it's done."],
    ] as const)(
      'emails the buyer when the %s cancels, with the product and price',
      async (role, sentence) => {
        await gateway.notify(
          { ...order, cancelledByRole: role, cancelledBy: `${role}-1` },
          'cancelled',
          `${role}-1`,
        );
        await flush();

        const emails = sentEmails();
        expect(emails).toHaveLength(1);
        expect(emails[0].to).toBe('ada@b.com');
        expect(emails[0].subject).toBe('Your order was cancelled');
        expect(emails[0].text).toContain('Order cancelled');
        expect(emails[0].text).toContain(sentence);
        expect(emails[0].text).toContain('iphone 12');
        expect(emails[0].text).toContain('₦75,000.50');
        expect(emails[0].text).toContain('View order');
        expect(emails[0].html).toContain('src="https://img/cover.jpg"');
        expect(emails[0].html).toContain('cid:order-cancelled-hero.jpg');
      },
    );

    it("never fails the order when the email can't be sent", async () => {
      (sendEmail as unknown as jest.Mock).mockImplementationOnce(() => {
        throw new Error('SMTP down');
      });
      const log = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      await expect(
        gateway.notify(order, 'placed', 'buyer-1'),
      ).resolves.toBeUndefined();
      await flush();

      expect(log).toHaveBeenCalledWith(
        'Order placed email for order-1 failed',
        expect.any(Error),
      );
    });
  });

  it('skips whoever is offline', async () => {
    redis.mget.mockResolvedValue(['socket-seller', null]);

    await gateway.notify(order, 'cancelled');

    expect(to.mock.calls).toEqual([['socket-seller']]);
  });

  it("doesn't throw when Redis fails", async () => {
    redis.mget.mockRejectedValue(new Error('redis down'));
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    await expect(gateway.notify(order, 'completed')).resolves.toBeUndefined();
    expect(emit).not.toHaveBeenCalled();
  });

  describe('push', () => {
    beforeEach(() => redis.mget.mockResolvedValue([null, null]));

    it('pushes a new order to the seller, not the buyer who placed it', async () => {
      await gateway.notify({ ...order, quantity: 2 }, 'placed', 'buyer-1');

      expect(push.send).toHaveBeenCalledWith(['seller-1'], {
        title: 'New order',
        body: 'Ada Obi ordered 2 × iphone 12',
        data: { type: 'order-updated', orderId: 'order-1', action: 'placed' },
      });
    });

    it('saves "New order" to the seller’s notifications', async () => {
      await gateway.notify({ ...order, quantity: 2 }, 'placed', 'buyer-1');

      expect(notifications.create).toHaveBeenCalledWith({
        userId: 'seller-1',
        type: NotificationType.ORDER_PLACED,
        title: 'New order',
        body: 'Ada Obi ordered 2 × iphone 12',
        data: { orderId: 'order-1', productId: 'product-1' },
      });
    });

    it('pushes a cancellation by the seller to the buyer, saying who', async () => {
      await gateway.notify(
        { ...order, cancelledBy: 'seller-1', cancelledByRole: 'seller' },
        'cancelled',
        'seller-1',
      );

      expect(push.send).toHaveBeenCalledWith(['buyer-1'], {
        title: 'Order cancelled',
        body: 'Ada Obi cancelled the order for iphone 12',
        data: {
          type: 'order-updated',
          orderId: 'order-1',
          action: 'cancelled',
          cancelledBy: 'seller-1',
          cancelledByRole: 'seller',
        },
      });
    });

    it("names the store when a store's order is cancelled by its owner", async () => {
      await gateway.notify(
        { ...order, cancelledBy: 'store-1', cancelledByRole: 'seller' },
        'cancelled',
        'seller-1',
      );

      expect(push.send).toHaveBeenCalledWith(
        ['buyer-1'],
        expect.objectContaining({
          body: 'Gadget Hub cancelled the order for iphone 12',
        }),
      );
    });

    it('pushes an expiry to both sides', async () => {
      await gateway.notify(order, 'expired');

      expect(push.send).toHaveBeenCalledWith(
        ['seller-1', 'buyer-1'],
        expect.objectContaining({ title: 'Order expired' }),
      );
    });

    it("doesn't throw when the push fails", async () => {
      push.send.mockRejectedValue(new Error('expo down'));
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      await expect(gateway.notify(order, 'completed')).resolves.toBeUndefined();
    });
  });

  describe('notifications', () => {
    beforeEach(() => redis.mget.mockResolvedValue([null, null]));

    it('tells the seller the buyer completed it', async () => {
      await gateway.notify(order, 'completed', 'buyer-1');

      expect(notifications.create).toHaveBeenCalledWith({
        userId: 'seller-1',
        type: NotificationType.ORDER_COMPLETED,
        title: 'Order completed',
        body: 'Ada marked order ORD-2113 as complete.',
        data: { orderId: 'order-1', productId: 'product-1' },
      });
    });

    it('tells the other side who cancelled', async () => {
      await gateway.notify(order, 'cancelled', 'buyer-1');

      expect(notifications.create).toHaveBeenCalledWith({
        userId: 'seller-1',
        type: NotificationType.ORDER_CANCELLED,
        title: 'Order cancelled',
        body: 'Ada cancelled ORD-2113 before handover.',
        data: { orderId: 'order-1', productId: 'product-1' },
      });
    });

    it.each([
      ['accepted', NotificationType.ORDER_ACCEPTED],
      ['declined', NotificationType.ORDER_DECLINED],
    ] as const)('tells the buyer their order was %s', async (action, type) => {
      await gateway.notify(order, action, 'seller-1');

      const text = {
        title: `Order ${action}`,
        body: `Your order for iphone 12 was ${action}`,
      };
      expect(notifications.create).toHaveBeenCalledWith({
        userId: 'buyer-1',
        type,
        ...text,
        data: { orderId: 'order-1', productId: 'product-1' },
      });
      expect(push.send).toHaveBeenCalledWith(
        ['buyer-1'],
        expect.objectContaining(text),
      );
    });

    it("doesn't add one for an expired order", async () => {
      await gateway.notify(order, 'expired');

      expect(notifications.create).not.toHaveBeenCalled();
    });
  });
});
