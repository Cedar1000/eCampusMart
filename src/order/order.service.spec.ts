import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as jwt from 'jsonwebtoken';

import { DeliveryDurationUnit } from 'src/common/delivery-duration/delivery-duration';
import { Offer } from 'src/offer/entities/offer.entity';
import { Product } from 'src/product/entities/product.entity';
import { ProductStatus } from 'src/product/enums/product-status.enum';
import { Order } from './entities/order.entity';
import { OrderStatus } from './enums/order-status.enum';
import { getHandoverCode } from './handover-code';
import { OrderService, pendingReviewsFor } from './order.service';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { PendingReview } from 'src/review/entities/pending-review.entity';
import { uploadToCloudinary } from 'utils/cloudinary';

jest.mock('qrcode', () => ({
  toDataURL: jest.fn((text: string) => `data:image/png;base64,${text}`),
}));
jest.mock('utils/cloudinary', () => ({ uploadToCloudinary: jest.fn() }));

const upload = uploadToCloudinary as jest.Mock;

type Values = Record<string, unknown>;

// Evaluates the few SQL fragments the order code uses, against an in-memory row
const evaluate = (
  expression: string,
  current: Values,
  params: Values,
): unknown => {
  const value = (term: string) =>
    term.startsWith(':') ? params[term.slice(1)] : current[term];

  const caseWhen = expression.match(
    /^CASE WHEN (\w+) = (:?\w+) THEN (:?\w+) ELSE (.+) END$/,
  );
  if (caseWhen) {
    const [, column, test, then, otherwise] = caseWhen;
    return String(value(column)) === String(value(test))
      ? evaluate(then, current, params)
      : evaluate(otherwise, current, params);
  }

  const sum = expression.match(/^(\w+) ([+-]) (:\w+)$/);
  if (sum) {
    const [, column, sign, term] = sum;
    const delta = Number(value(term));
    return Number(current[column]) + (sign === '+' ? delta : -delta);
  }

  return value(expression);
};

const matches = (where: string, current: Values, params: Values) =>
  where.split(' AND ').every((clause) => {
    const [column, operator, term] = clause.split(' ');
    if (column === 'id') return true;
    if (operator === 'IN') {
      const list = params[term.slice('(:...'.length, -1)] as unknown[];
      return list.includes(current[column]);
    }
    const left = Number(current[column]);
    const right = Number(/^\d+$/.test(term) ? term : params[term.slice(1)]);
    if (operator === '>=') return left >= right;
    if (operator === '>') return left > right;
    return (
      current[column] ===
      (/^\d+$/.test(term) ? Number(term) : params[term.slice(1)])
    );
  });

const fakeUpdate = (
  rows: () => { row: Values | null; product: Values | null },
) => {
  let target: unknown;
  let fields: Values = {};
  let where = '';
  let params: Values = {};
  const builder = {
    update: (entity: unknown) => ((target = entity), builder),
    set: (values: Values) => ((fields = values), builder),
    where: (clause: string, values: Values) => (
      (where = clause),
      (params = values),
      builder
    ),
    execute: () => {
      const current = target === Order ? rows().row : rows().product;
      if (!current || !matches(where, current, params)) return { affected: 0 };

      // Every SET expression reads the row as it was before the update
      const before = { ...current };
      for (const [key, set] of Object.entries(fields)) {
        current[key] =
          typeof set === 'function'
            ? evaluate((set as () => string)(), before, params)
            : set;
      }
      return { affected: 1 };
    },
  };
  return builder;
};

describe('OrderService', () => {
  let row: Partial<Order> | null;
  let product: Partial<Product> | null;
  let store: Partial<ProductStore> | null;
  let offer: Partial<Offer> | null;
  let findOne: jest.Mock;
  let repo: {
    create: jest.Mock;
    save: jest.Mock;
    update: jest.Mock;
    find: jest.Mock;
    count: jest.Mock;
    findOne: jest.Mock;
    findOneBy: jest.Mock;
    manager: unknown;
  };
  let gateway: { notify: jest.Mock };
  let service: OrderService;

  const order = (quantity?: number) =>
    service.create({ productId: 'product-1', quantity }, 'buyer-1');

  // The buyer completes with the token in the seller's QR
  const complete = (id = 'order-1', userId = 'buyer-1') =>
    service.complete(
      id,
      userId,
      jwt.sign(
        { orderId: id, sellerId: 'seller-1', purpose: 'order-handover' },
        'test-secret',
      ),
    );

  const originalSecret = process.env.JWT_SECRET;
  beforeAll(() => {
    process.env.JWT_SECRET = 'test-secret';
  });
  afterAll(() => {
    if (originalSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
  });

  beforeEach(() => {
    row = {
      id: 'order-1',
      buyerId: 'buyer-1',
      sellerId: 'seller-1',
      productId: 'product-1',
      quantity: 1,
      status: OrderStatus.PENDING,
    };
    product = {
      id: 'product-1',
      userId: 'seller-1',
      storeId: 'store-1',
      isStoreProduct: false,
      price: '75000.50' as unknown as number,
      quantity: 3,
      status: ProductStatus.ACTIVE,
      deliveryDuration: 72,
      deliveryDurationUnit: DeliveryDurationUnit.HOURS,
    };
    store = { id: 'store-1' };
    offer = { id: 'offer-1' };

    // Runs the service's conditional updates against `row` and `product`
    const manager = {
      findOne: (findOne = jest.fn((entity: unknown) => {
        if (entity === Offer) return offer && { ...offer };
        if (entity === Order) return row && { ...row };
        if (entity === ProductStore) return store && { ...store };
        return product && { ...product };
      })),
      createQueryBuilder: () => fakeUpdate(() => ({ row, product })),
      insert: jest.fn(),
      getRepository: () => repo,
      transaction: jest.fn((run: (m: unknown) => unknown): unknown =>
        run(manager),
      ),
    };

    repo = {
      create: jest.fn((fields: object) => fields),
      save: jest.fn((fields: object) => ({ id: 'order-new', ...fields })),
      update: jest.fn(),
      find: jest.fn(() => [row]),
      count: jest.fn(() => 1),
      findOne: jest.fn(() => row && { ...row }),
      findOneBy: jest.fn(() => row),
      manager,
    };
    gateway = { notify: jest.fn() };
    service = new OrderService(
      repo as never,
      gateway as never,
      { between: jest.fn(() => Promise.resolve(false)) } as never,
    );
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    upload.mockReset().mockResolvedValue('https://res.cloudinary.com/qr.png');
  });

  it('places the order without an expiresAt or QR code', async () => {
    const result = await order();

    expect(upload).not.toHaveBeenCalled();
    expect(result.data).not.toHaveProperty('expiresAt');
    expect(result.data).not.toHaveProperty('qrCode');
    expect(new Order()).not.toHaveProperty('setExpiration');
    expect(gateway.notify).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'order-new', sellerId: 'seller-1' }),
      'placed',
      'buyer-1',
    );
  });

  describe('the delivery duration of a new order', () => {
    const { HOURS, DAYS } = DeliveryDurationUnit;
    const none = { deliveryDuration: null, deliveryDurationUnit: null };
    const fiveDays = { deliveryDuration: 5, deliveryDurationUnit: DAYS };
    const threeDays = { deliveryDuration: 3, deliveryDurationUnit: DAYS };

    const acceptOffer = (duration: Partial<Offer>) =>
      service.create({ productId: 'product-1' }, 'buyer-1', {
        id: 'offer-1',
        amount: 500000,
        ...duration,
      });

    it("is the accepted offer's", async () => {
      const result = await acceptOffer(fiveDays);

      expect(repo.save).toHaveBeenCalledWith(expect.objectContaining(fiveDays));
      expect(result.data).toMatchObject({ offerId: 'offer-1', ...fiveDays });
    });

    it.each([
      ['an offer without one', () => acceptOffer(none)],
      ['no offer', () => order()],
    ])("is the product's with %s", async (_case, place) => {
      await place();

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining({
          deliveryDuration: 72,
          deliveryDurationUnit: HOURS,
        }),
      );
      // The mock returns every field, but the database only the selected ones
      expect(findOne).toHaveBeenCalledWith(
        Product,
        expect.objectContaining({
          select: expect.arrayContaining([
            'deliveryDuration',
            'deliveryDurationUnit',
          ]) as string[],
        }),
      );
    });

    it("is the store's when neither the offer nor product has one", async () => {
      Object.assign(product!, { isStoreProduct: true, ...none });
      Object.assign(store!, threeDays);

      await acceptOffer(none);

      expect(repo.save).toHaveBeenCalledWith(
        expect.objectContaining(threeDays),
      );
    });

    it('is left out when none is set, without refusing the order', async () => {
      Object.assign(product!, none);

      const result = await acceptOffer(none);

      expect(result.data).toMatchObject({ id: 'order-new' });
      expect(result.data).not.toHaveProperty('deliveryDuration');
    });
  });

  describe('accept', () => {
    const HOUR = 60 * 60 * 1000;
    const now = new Date('2026-12-01T10:00:00.000Z');

    beforeEach(() => {
      jest.useFakeTimers({ now });
      row!.amount = 7500050;
    });
    afterEach(() => jest.useRealTimers());

    it('gives the seller 48 hours from when the order is placed', async () => {
      const result = await order();

      expect(result.data.acceptBy).toEqual(new Date(now.getTime() + 48 * HOUR));
    });

    it('works until acceptBy', async () => {
      row!.acceptBy = new Date(now.getTime() + 1);

      await service.accept('order-1', 'seller-1');

      expect(row!.status).toBe(OrderStatus.ACCEPTED);
    });

    it('is refused from acceptBy, before the sweep runs', async () => {
      row!.acceptBy = now;

      await expect(service.accept('order-1', 'seller-1')).rejects.toThrow(
        'The time to accept this order has passed',
      );
      expect(upload).not.toHaveBeenCalled();
      expect(row!.status).toBe(OrderStatus.PENDING);
    });

    it('still works for older orders without an acceptBy', async () => {
      row!.acceptBy = null;

      await service.accept('order-1', 'seller-1');

      expect(row!.status).toBe(OrderStatus.ACCEPTED);
    });

    it.each([
      [24, DeliveryDurationUnit.HOURS, 24],
      [72, DeliveryDurationUnit.HOURS, 72],
      [5, DeliveryDurationUnit.DAYS, 120],
    ])('expires %s %s after accepting', async (duration, unit, hours) => {
      product!.deliveryDuration = duration;
      product!.deliveryDurationUnit = unit;
      const expiresAt = new Date(now.getTime() + hours * HOUR);

      const result = await service.accept('order-1', 'seller-1');

      expect(row).toMatchObject({
        status: OrderStatus.ACCEPTED,
        acceptedAt: now,
        expiresAt,
        qrCode: 'https://res.cloudinary.com/qr.png',
      });
      expect(result.data).toMatchObject({ expiresAt, amount: 75000.5 });
    });

    it('makes a QR the buyer can complete with until the order expires', async () => {
      await service.accept('order-1', 'seller-1');

      const [image] = upload.mock.calls[0] as [string];
      const token = image.replace('data:image/png;base64,', '');
      expect(jwt.decode(token)).toMatchObject({
        orderId: 'order-1',
        exp: (now.getTime() + 72 * HOUR) / 1000,
      });

      // Past the 48 hours every QR used to last
      jest.setSystemTime(now.getTime() + 71 * HOUR);
      await service.complete('order-1', 'buyer-1', token);
      expect(row!.status).toBe(OrderStatus.COMPLETED);
    });

    it('refuses the QR once the order has expired', async () => {
      await service.accept('order-1', 'seller-1');
      const [image] = upload.mock.calls[0] as [string];

      jest.setSystemTime(now.getTime() + 72 * HOUR);
      await expect(
        service.complete(
          'order-1',
          'buyer-1',
          image.replace('data:image/png;base64,', ''),
        ),
      ).rejects.toThrow('Invalid or expired handover token');
    });

    it('uses the duration saved on the order, not the current ones', async () => {
      Object.assign(row!, {
        offerId: 'offer-1',
        deliveryDuration: 48,
        deliveryDurationUnit: DeliveryDurationUnit.HOURS,
      });
      Object.assign(offer!, {
        deliveryDuration: 5,
        deliveryDurationUnit: DeliveryDurationUnit.DAYS,
      });

      await service.accept('order-1', 'seller-1');

      expect(row!.expiresAt).toEqual(new Date(now.getTime() + 48 * HOUR));
    });

    // These orders have no saved duration, so it's looked up when accepting
    it("uses the offer's duration instead of the product's", async () => {
      row!.offerId = 'offer-1';
      Object.assign(offer!, {
        deliveryDuration: 5,
        deliveryDurationUnit: DeliveryDurationUnit.DAYS,
      });

      await service.accept('order-1', 'seller-1');

      expect(findOne).toHaveBeenCalledWith(
        Offer,
        expect.objectContaining({ where: { id: 'offer-1' } }),
      );
      expect(row).toMatchObject({
        deliveryDuration: 5,
        deliveryDurationUnit: DeliveryDurationUnit.DAYS,
        expiresAt: new Date(now.getTime() + 120 * HOUR),
      });
    });

    it('needs no duration on the product when the offer has one', async () => {
      row!.offerId = 'offer-1';
      Object.assign(product!, {
        deliveryDuration: null,
        deliveryDurationUnit: null,
      });
      Object.assign(offer!, {
        deliveryDuration: 24,
        deliveryDurationUnit: DeliveryDurationUnit.HOURS,
      });

      await service.accept('order-1', 'seller-1');

      expect(row!.expiresAt).toEqual(new Date(now.getTime() + 24 * HOUR));
    });

    it("uses the product's duration when the offer has none", async () => {
      row!.offerId = 'offer-1';
      Object.assign(offer!, {
        deliveryDuration: null,
        deliveryDurationUnit: null,
      });

      await service.accept('order-1', 'seller-1');

      expect(row!.expiresAt).toEqual(new Date(now.getTime() + 72 * HOUR));
    });

    it("uses the store's duration when its product has none", async () => {
      Object.assign(product!, {
        isStoreProduct: true,
        deliveryDuration: null,
        deliveryDurationUnit: null,
      });
      Object.assign(store!, {
        deliveryDuration: 3,
        deliveryDurationUnit: DeliveryDurationUnit.DAYS,
      });

      await service.accept('order-1', 'seller-1');

      expect(row!.expiresAt).toEqual(new Date(now.getTime() + 72 * HOUR));
      // The mock returns every field, but the database only the selected ones
      expect(findOne).toHaveBeenCalledWith(
        Product,
        expect.objectContaining({
          select: expect.arrayContaining([
            'storeId',
            'isStoreProduct',
          ]) as string[],
        }),
      );
    });

    it.each([
      ['store', 'store-1'],
      ['product', null],
    ])('refuses when no duration is set on the %s', async (name, storeId) => {
      Object.assign(product!, {
        storeId,
        deliveryDuration: null,
        deliveryDurationUnit: null,
      });

      await expect(service.accept('order-1', 'seller-1')).rejects.toThrow(
        `Set a delivery duration on your ${name} before accepting this order`,
      );
      expect(row!.status).toBe(OrderStatus.PENDING);
    });

    it('caps a duration too long to be a date', async () => {
      product!.deliveryDuration = 2147483647;
      product!.deliveryDurationUnit = DeliveryDurationUnit.DAYS;

      await service.accept('order-1', 'seller-1');

      expect(row!.expiresAt).toEqual(new Date('9999-12-31T00:00:00.000Z'));
    });

    it('gives the seller the QR and the handover code', async () => {
      const result = await service.accept('order-1', 'seller-1');

      expect(result.data).toHaveProperty('qrCode');
      expect(result.data).toHaveProperty(
        'handoverCode',
        getHandoverCode('order-1'),
      );
      expect(row).not.toHaveProperty('handoverCode');

      expect(gateway.notify).toHaveBeenCalledWith(
        expect.objectContaining({ status: OrderStatus.ACCEPTED }),
        'accepted',
        'seller-1',
      );
      const [[shared]] = gateway.notify.mock.calls as [[object]];
      expect(shared).not.toHaveProperty('qrCode');
      expect(shared).not.toHaveProperty('handoverCode');
    });

    it('stays pending when the QR upload fails', async () => {
      upload.mockRejectedValue(new Error('cloudinary down'));
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

      await expect(service.accept('order-1', 'seller-1')).rejects.toThrow(
        ServiceUnavailableException,
      );
      expect(row!.status).toBe(OrderStatus.PENDING);
      expect(gateway.notify).not.toHaveBeenCalled();
    });

    it("can't accept an order cancelled meanwhile", async () => {
      upload.mockImplementation(() => {
        row!.status = OrderStatus.CANCELLED;
        return Promise.resolve('https://res.cloudinary.com/qr.png');
      });

      await expect(service.accept('order-1', 'seller-1')).rejects.toThrow(
        ConflictException,
      );
      expect(row!.status).toBe(OrderStatus.CANCELLED);
      expect(gateway.notify).not.toHaveBeenCalled();
    });

    it.each(['buyer-1', 'other'])('refuses %s', async (user) => {
      await expect(service.accept('order-1', user)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it.each([
      OrderStatus.ACCEPTED,
      OrderStatus.COMPLETED,
      OrderStatus.CANCELLED,
      OrderStatus.EXPIRED,
    ])('refuses an order that is %s', async (status) => {
      row!.status = status;

      await expect(service.accept('order-1', 'seller-1')).rejects.toThrow(
        `This order is already ${status}`,
      );
    });

    it('returns 404 for an unknown order', async () => {
      row = null;

      await expect(service.accept('nope', 'seller-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('decline', () => {
    it('declines the order and leaves the stock alone', async () => {
      row!.amount = 7500050;

      const result = await service.decline('order-1', 'seller-1');

      expect(row).toMatchObject({
        status: OrderStatus.DECLINED,
        declinedAt: expect.any(Date) as Date,
      });
      expect(row).not.toHaveProperty('expiresAt');
      expect(upload).not.toHaveBeenCalled();
      expect(product!.quantity).toBe(3);
      expect(result.data).toMatchObject({
        status: OrderStatus.DECLINED,
        amount: 75000.5,
      });
      expect(gateway.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          status: OrderStatus.DECLINED,
          amount: 7500050,
        }),
        'declined',
        'seller-1',
      );
    });

    it('needs no delivery duration', async () => {
      Object.assign(product!, {
        deliveryDuration: null,
        deliveryDurationUnit: null,
      });

      await service.decline('order-1', 'seller-1');

      expect(row!.status).toBe(OrderStatus.DECLINED);
    });

    it.each(['buyer-1', 'other'])('refuses %s', async (user) => {
      await expect(service.decline('order-1', user)).rejects.toThrow(
        'Only the seller can decline this order',
      );
      expect(row!.status).toBe(OrderStatus.PENDING);
    });

    it.each([
      OrderStatus.ACCEPTED,
      OrderStatus.DECLINED,
      OrderStatus.COMPLETED,
      OrderStatus.CANCELLED,
      OrderStatus.EXPIRED,
    ])('refuses an order that is %s', async (status) => {
      row!.status = status;

      await expect(service.decline('order-1', 'seller-1')).rejects.toThrow(
        `This order is already ${status}`,
      );
      expect(gateway.notify).not.toHaveBeenCalled();
    });

    it('lets only one of an accept and a decline go through', async () => {
      const results = await Promise.allSettled([
        service.accept('order-1', 'seller-1'),
        service.decline('order-1', 'seller-1'),
      ]);

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(gateway.notify).toHaveBeenCalledTimes(1);
    });

    it("can't be accepted, cancelled or completed afterwards", async () => {
      await service.decline('order-1', 'seller-1');

      for (const change of [
        () => service.accept('order-1', 'seller-1'),
        () => service.cancel('order-1', 'buyer-1'),
        () => complete(),
      ]) {
        await expect(change()).rejects.toThrow(
          'This order is already declined',
        );
      }
    });

    it('returns 404 for an unknown order', async () => {
      row = null;

      await expect(service.decline('nope', 'seller-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  it('sends nothing when the order is refused', async () => {
    await expect(order(4)).rejects.toThrow(ConflictException);
    expect(gateway.notify).not.toHaveBeenCalled();
  });

  it('takes the seller and price from the product', async () => {
    const result = await order();

    expect(result.data).toMatchObject({
      productId: 'product-1',
      buyerId: 'buyer-1',
      sellerId: 'seller-1',
      isStoreOrder: false,
      quantity: 1,
      amount: 75000.5,
    });
    // Saved in kobo, returned in naira
    expect(repo.save).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 7500050 }),
    );
    expect(result.data).not.toHaveProperty('storeId', 'store-1');
  });

  describe('placing an order', () => {
    it('leaves the stock alone', async () => {
      const result = await order(3);

      expect(result.data).toMatchObject({ quantity: 3, amount: 225001.5 });
      expect(product).toMatchObject({
        quantity: 3,
        status: ProductStatus.ACTIVE,
      });
    });

    it('refuses more units than are in stock', async () => {
      await expect(order(4)).rejects.toThrow('Only 3 of this product left');
      expect(repo.save).not.toHaveBeenCalled();
    });

    it.each([ProductStatus.OUT_OF_STOCK, ProductStatus.SOLD])(
      'refuses a product that is %s',
      async (status) => {
        product!.status = status;

        await expect(order()).rejects.toThrow(
          'This product is no longer available',
        );
        expect(repo.save).not.toHaveBeenCalled();
      },
    );
  });

  it('uses the amount of an accepted offer for one unit', async () => {
    const result = await service.create({ productId: 'product-1' }, 'buyer-1', {
      id: 'offer-1',
      amount: 500000,
    });

    expect(result.data).toMatchObject({
      offerId: 'offer-1',
      quantity: 1,
      amount: 5000,
    });
  });

  it('records the store for a store product', async () => {
    product!.isStoreProduct = true;

    const result = await order();

    expect(result.data).toMatchObject({
      isStoreOrder: true,
      storeId: 'store-1',
      sellerId: 'seller-1',
    });
  });

  it("refuses an order on the buyer's own product", async () => {
    product!.userId = 'buyer-1';

    await expect(order()).rejects.toThrow(BadRequestException);
  });

  it('refuses a product that no longer exists', async () => {
    product = null;

    await expect(order()).rejects.toThrow(NotFoundException);
  });

  it('lists orders through the query', async () => {
    const result = await service.findAll(
      { page: '1' } as never,
      'seller',
      'seller-1',
    );

    expect(result).toMatchObject({ status: 'success', count: 1, data: [row] });
  });

  it.each(['buyer-1', 'seller-1'])('lets %s update the order', async (user) => {
    const result = await service.update(
      'order-1',
      { metadata: 'Gate 2' },
      user,
    );

    expect(result.data).toMatchObject({ metadata: 'Gate 2' });
  });

  it.each([OrderStatus.ACCEPTED, OrderStatus.DECLINED, OrderStatus.COMPLETED])(
    "can't be updated to %s",
    async (status) => {
      await expect(
        service.update('order-1', { status }, 'seller-1'),
      ).rejects.toThrow(BadRequestException);
      expect(repo.save).not.toHaveBeenCalled();
    },
  );

  it('refuses anyone else', async () => {
    await expect(
      service.update('order-1', { status: OrderStatus.COMPLETED }, 'other'),
    ).rejects.toThrow(ForbiddenException);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown order', async () => {
    row = null;

    await expect(service.update('nope', {}, 'buyer-1')).rejects.toThrow(
      NotFoundException,
    );
  });

  describe('deleting an expired order', () => {
    beforeEach(() => {
      row!.status = OrderStatus.EXPIRED;
    });

    it.each([
      ['seller-1', { hiddenBySeller: true }],
      ['buyer-1', { hiddenByBuyer: true }],
    ])('hides it from %s’s list only', async (user, hidden) => {
      await service.remove('order-1', user);

      expect(repo.update).toHaveBeenCalledWith('order-1', hidden);
    });

    it.each([
      OrderStatus.PENDING,
      OrderStatus.COMPLETED,
      OrderStatus.CANCELLED,
    ])('refuses an order that is %s', async (status) => {
      row!.status = status;

      await expect(service.remove('order-1', 'seller-1')).rejects.toThrow(
        BadRequestException,
      );
      expect(repo.update).not.toHaveBeenCalled();
    });

    it('refuses someone else’s order', async () => {
      await expect(service.remove('order-1', 'someone')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('leaves the hidden orders out of that side’s list', async () => {
      await service.findAll({} as never, 'buyer', 'buyer-1');

      expect(repo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: [
            expect.objectContaining({
              buyerId: 'buyer-1',
              hiddenByBuyer: false,
            }),
          ] as object,
        }),
      );
    });
  });

  describe('cancel and complete', () => {
    // The accepted order is for 2 of the product's 3 units
    beforeEach(() => {
      row!.quantity = 2;
      row!.status = OrderStatus.ACCEPTED;
    });

    it('cancelling leaves the stock alone', async () => {
      const result = await service.cancel('order-1', 'seller-1');

      expect(result.data).toMatchObject({ status: OrderStatus.CANCELLED });
      expect(row!.status).toBe(OrderStatus.CANCELLED);
      expect(product).toMatchObject({
        quantity: 3,
        status: ProductStatus.ACTIVE,
      });
      expect(gateway.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'order-1',
          status: OrderStatus.CANCELLED,
        }),
        'cancelled',
        'seller-1',
      );
    });

    it.each([
      ['buyer-1', 'buyer', 'buyer-1'],
      ['seller-1', 'seller', 'seller-1'],
    ])(
      'records that %s cancelled, and when',
      async (user, role, cancelledBy) => {
        const result = await service.cancel('order-1', user);

        expect(row).toMatchObject({
          cancelledBy,
          cancelledByRole: role,
          cancelledAt: expect.any(Date) as Date,
        });
        expect(result.data).toMatchObject({
          cancelledBy,
          cancelledByRole: role,
        });
      },
    );

    it("records a store order's cancellation by its owner as the store", async () => {
      Object.assign(row!, { isStoreOrder: true, storeId: 'store-1' });

      await service.cancel('order-1', 'seller-1');

      expect(row).toMatchObject({
        cancelledBy: 'store-1',
        cancelledByRole: 'seller',
      });
    });

    it('returns the closed order in naira', async () => {
      row!.amount = 7500050;

      const result = await service.cancel('order-1', 'buyer-1');

      expect(result.data.amount).toBe(75000.5);
      expect(gateway.notify).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 7500050 }),
        'cancelled',
        'buyer-1',
      );
    });

    it('creates a pending review for each side when completed', async () => {
      await complete();

      const { insert } = repo.manager as { insert: jest.Mock };
      expect(insert).toHaveBeenCalledWith(PendingReview, [
        {
          orderId: 'order-1',
          productId: 'product-1',
          buyerId: 'buyer-1',
          sellerId: 'seller-1',
          senderId: 'buyer-1',
          senderIsStore: false,
          receiverId: 'seller-1',
          receiverIsStore: false,
        },
        {
          orderId: 'order-1',
          productId: 'product-1',
          buyerId: 'buyer-1',
          sellerId: 'seller-1',
          senderId: 'seller-1',
          senderIsStore: false,
          receiverId: 'buyer-1',
          receiverIsStore: false,
        },
      ]);
    });

    it("puts the store on the seller's side of a store order's reviews", () => {
      const [buyerReview, sellerReview] = pendingReviewsFor({
        id: 'order-1',
        productId: 'product-1',
        buyerId: 'buyer-1',
        sellerId: 'seller-1',
        isStoreOrder: true,
        storeId: 'store-1',
      });

      expect(buyerReview).toMatchObject({
        senderId: 'buyer-1',
        receiverId: 'store-1',
        receiverIsStore: true,
      });
      expect(sellerReview).toMatchObject({
        senderId: 'store-1',
        senderIsStore: true,
        receiverId: 'buyer-1',
      });
    });

    it('creates no pending reviews when cancelled', async () => {
      await service.cancel('order-1', 'buyer-1');

      expect(
        (repo.manager as { insert: jest.Mock }).insert,
      ).not.toHaveBeenCalled();
    });

    it('records when an order was completed', async () => {
      await complete();

      expect(row).toMatchObject({ completedAt: expect.any(Date) as Date });
      expect(row!.cancelledBy).toBeUndefined();
    });

    it('completing takes the units and keeps the rest on sale', async () => {
      const result = await complete();

      expect(result.data).toMatchObject({ status: OrderStatus.COMPLETED });
      expect(product).toMatchObject({
        quantity: 1,
        status: ProductStatus.ACTIVE,
      });
      expect(gateway.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'order-1',
          status: OrderStatus.COMPLETED,
        }),
        'completed',
        'buyer-1',
      );
    });

    it('completing the order for the last units marks the product out of stock', async () => {
      row!.quantity = 3;

      await complete();

      expect(product).toMatchObject({
        quantity: 0,
        status: ProductStatus.OUT_OF_STOCK,
      });
    });

    it('refuses to complete when there are fewer units left than ordered', async () => {
      product!.quantity = 1;

      await expect(complete()).rejects.toThrow('Only 1 of this product left');
      expect(product!.quantity).toBe(1);
      expect(gateway.notify).not.toHaveBeenCalled();
    });

    it('refuses to complete once the product is out of stock', async () => {
      Object.assign(product!, {
        quantity: 0,
        status: ProductStatus.OUT_OF_STOCK,
      });

      await expect(complete()).rejects.toThrow(
        'This product is no longer available',
      );
    });

    it("doesn't let accepted orders take more units than there are", async () => {
      await complete();

      // Another accepted order for 2 units, while only 1 is left
      row = { ...row!, id: 'order-2', status: OrderStatus.ACCEPTED };

      await expect(complete('order-2')).rejects.toThrow(
        'Only 1 of this product left',
      );
      expect(product!.quantity).toBe(1);
    });

    it('refuses to complete before the seller accepts', async () => {
      row!.status = OrderStatus.PENDING;

      await expect(complete()).rejects.toThrow(
        "The seller hasn't accepted this order yet",
      );
      expect(product!.quantity).toBe(3);
    });

    it.each(['buyer-1', 'seller-1'])(
      'lets %s cancel before the seller accepts',
      async (user) => {
        row!.status = OrderStatus.PENDING;

        await service.cancel('order-1', user);

        expect(row!.status).toBe(OrderStatus.CANCELLED);
      },
    );

    it('refuses an order that is already closed', async () => {
      row!.status = OrderStatus.COMPLETED;

      await expect(service.cancel('order-1', 'buyer-1')).rejects.toThrow(
        'This order is already completed',
      );
      expect(gateway.notify).not.toHaveBeenCalled();
    });

    it('lets only one of a cancel and a complete go through', async () => {
      const results = await Promise.allSettled([
        service.cancel('order-1', 'buyer-1'),
        complete(),
      ]);

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(product!.quantity).toBe(3);
    });

    it('lets only the buyer complete', async () => {
      await expect(complete('order-1', 'other')).rejects.toThrow(
        ForbiddenException,
      );
      expect(product!.quantity).toBe(3);
    });

    it('returns 404 for an unknown order', async () => {
      row = null;

      await expect(service.cancel('nope', 'buyer-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('the handover code', () => {
    const MINUTE = 60 * 1000;
    const now = new Date('2026-12-01T10:00:00.000Z');
    let code: string;
    let wrong: string;

    const submit = (value: string = code, userId = 'buyer-1') =>
      service.completeWithCode('order-1', userId, value);

    beforeEach(() => {
      jest.useFakeTimers({ now });
      code = getHandoverCode('order-1');
      wrong = code === '000000' ? '000001' : '000000';
      Object.assign(row!, {
        status: OrderStatus.ACCEPTED,
        expiresAt: new Date(now.getTime() + 24 * 60 * MINUTE),
        handoverCodeAttempts: 0,
        handoverCodeLockedUntil: null,
      });
      repo.update.mockImplementation(
        (where: string | Partial<Order>, changes: Partial<Order>) => {
          if (
            typeof where !== 'string' &&
            where.handoverCodeAttempts !== row!.handoverCodeAttempts
          ) {
            return { affected: 0 };
          }
          Object.assign(row!, changes);
          return { affected: 1 };
        },
      );
    });
    afterEach(() => jest.useRealTimers());

    it('is 6 digits, and different for each order', () => {
      const codes = Array.from({ length: 200 }, (_, i) =>
        getHandoverCode(`order-${i}`),
      );

      expect(codes.every((value) => /^\d{6}$/.test(value))).toBe(true);
      expect(new Set(codes).size).toBeGreaterThan(190);
      expect(getHandoverCode('order-1')).toBe(getHandoverCode('order-1'));
    });

    it('completes the order like the QR does', async () => {
      const result = await submit();

      expect(result.data).not.toHaveProperty('handoverCode');
      expect(row!.status).toBe(OrderStatus.COMPLETED);
      expect(product!.quantity).toBe(2);
      expect(gateway.notify).toHaveBeenCalledWith(
        expect.objectContaining({ status: OrderStatus.COMPLETED }),
        'completed',
        'buyer-1',
      );
    });

    it.each(['seller-1', 'other'])("can't be submitted by %s", async (user) => {
      await expect(submit(code, user)).rejects.toThrow(ForbiddenException);
      expect(repo.update).not.toHaveBeenCalled();
      expect(row!.status).toBe(OrderStatus.ACCEPTED);
    });

    it("refuses another order's code", async () => {
      await expect(submit(getHandoverCode('order-2'))).rejects.toThrow(
        'Incorrect handover code. 4 attempts left',
      );
      expect(row!.status).toBe(OrderStatus.ACCEPTED);
      expect(row!.handoverCodeAttempts).toBe(1);
    });

    it('locks after 5 wrong codes, even for the right one', async () => {
      for (const left of ['4 attempts', '3 attempts', '2 attempts']) {
        await expect(submit(wrong)).rejects.toThrow(`${left} left`);
      }
      await expect(submit(wrong)).rejects.toThrow('1 attempt left');
      await expect(submit(wrong)).rejects.toThrow(ForbiddenException);

      jest.setSystemTime(now.getTime() + 29 * MINUTE);
      const error = (await submit().catch((e: unknown) => e)) as {
        getResponse: () => unknown;
      };
      expect(error).toBeInstanceOf(ForbiddenException);
      expect(error.getResponse()).toMatchObject({
        message:
          "Too many incorrect codes. Try again in 1 minute, or scan the seller's QR.",
        lockedUntil: '2026-12-01T10:30:00.000Z',
        remainingSeconds: 60,
      });
      expect(row!.status).toBe(OrderStatus.ACCEPTED);
    });

    it('allows 5 more once the lock ends', async () => {
      row!.handoverCodeAttempts = 5;
      row!.handoverCodeLockedUntil = now;

      await expect(submit(wrong)).rejects.toThrow('4 attempts left');
      expect(row!.handoverCodeAttempts).toBe(6);
      await submit();

      expect(row!.status).toBe(OrderStatus.COMPLETED);
    });

    it('stops working for good after 20 wrong codes, but not the QR', async () => {
      const blocked = { lockedUntil: null, remainingSeconds: null };

      for (let attempt = 1; attempt <= 20; attempt++) {
        const error = (await submit(wrong).catch((e: unknown) => e)) as {
          getResponse: () => unknown;
        };
        if (attempt === 20) {
          expect(error.getResponse()).toMatchObject(blocked);
        } else {
          expect(error.getResponse()).not.toMatchObject(blocked);
        }
        // Past any lock
        jest.setSystemTime(Date.now() + 31 * MINUTE);
      }

      await expect(submit()).rejects.toThrow(
        "This order's code can't be used anymore",
      );
      expect(row!.handoverCodeAttempts).toBe(20);
      expect(row!.status).toBe(OrderStatus.ACCEPTED);

      await complete();
      expect(row!.status).toBe(OrderStatus.COMPLETED);
    });

    it.each([4, 19])(
      'accepts the right code after %s wrong ones',
      async (n) => {
        row!.handoverCodeAttempts = n;

        await submit();

        expect(row!.status).toBe(OrderStatus.COMPLETED);
      },
    );

    it('still takes the QR while the code is locked', async () => {
      row!.handoverCodeAttempts = 5;
      row!.handoverCodeLockedUntil = new Date(now.getTime() + MINUTE);

      await complete();

      expect(row!.status).toBe(OrderStatus.COMPLETED);
    });

    it("doesn't check codes sent at the same time without counting them", async () => {
      const results = await Promise.allSettled([
        submit(wrong),
        submit(wrong),
        submit(),
      ]);

      const reasons = results.map((r) =>
        r.status === 'rejected' ? (r.reason as unknown) : null,
      );
      expect(reasons[0]).toBeInstanceOf(BadRequestException);
      expect(reasons[1]).toBeInstanceOf(ConflictException);
      expect(reasons[2]).toBeInstanceOf(ConflictException);
      expect(row!.handoverCodeAttempts).toBe(1);
      expect(row!.status).toBe(OrderStatus.ACCEPTED);
    });

    it("doesn't count the right code when completing fails", async () => {
      product!.quantity = 0;
      row!.handoverCodeAttempts = 19;

      await expect(submit()).rejects.toThrow(ConflictException);

      expect(row!.handoverCodeAttempts).toBe(19);
      expect(row!.handoverCodeLockedUntil).toBeNull();
    });

    it('expires with the order, before the sweep runs', async () => {
      row!.expiresAt = now;

      await expect(submit()).rejects.toThrow('This handover code has expired');
      expect(repo.update).not.toHaveBeenCalled();
    });

    it.each([
      [OrderStatus.PENDING, "The seller hasn't accepted this order yet"],
      [OrderStatus.DECLINED, 'This order is already declined'],
      [OrderStatus.CANCELLED, 'This order is already cancelled'],
      [OrderStatus.COMPLETED, 'This order is already completed'],
      [OrderStatus.EXPIRED, 'This order is already expired'],
    ])('is refused when the order is %s', async (status, message) => {
      row!.status = status;

      await expect(submit()).rejects.toThrow(message);
      expect(repo.update).not.toHaveBeenCalled();
    });

    it('returns 404 for an unknown order', async () => {
      row = null;

      await expect(submit()).rejects.toThrow(NotFoundException);
    });

    it("is only in the seller's list, with the QR", async () => {
      row!.qrCode = 'https://res.cloudinary.com/qr.png';
      const shared = { ...row };
      delete shared.qrCode;
      const seller = await service.findAll({} as never, 'seller', 'seller-1');
      const buyer = await service.findAll({} as never, 'buyer', 'buyer-1');

      expect(seller.data).toEqual([{ ...row, handoverCode: code }]);
      expect(buyer.data).toEqual([shared]);
    });

    it.each([
      OrderStatus.PENDING,
      OrderStatus.DECLINED,
      OrderStatus.CANCELLED,
      OrderStatus.COMPLETED,
      OrderStatus.EXPIRED,
    ])("isn't in the seller's list when %s", async (status) => {
      row!.status = status;

      const seller = await service.findAll({} as never, 'seller', 'seller-1');

      expect((seller.data as object[])[0]).not.toHaveProperty('handoverCode');
    });
  });
});
