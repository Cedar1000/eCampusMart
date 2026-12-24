import { ValidationPipe } from '@nestjs/common';

import { TransferWalletDto } from 'src/wallet/dto/transfer-wallet.dto';

import { ProductController } from './product.controller';
import { ownerListingStatuses } from './product.service';

const OWNER = 'owner-1';
const OTHER = 'other-1';
const STORE = 'store-1';

describe('ownerListingStatuses', () => {
  it('is on sale and sold out by default', () => {
    expect(ownerListingStatuses()).toBe('active,out-of-stock');
  });

  it.each([
    ['out-of-stock', 'out-of-stock'],
    ['active', 'active'],
    ['active,out-of-stock', 'active,out-of-stock'],
    // Statuses an owner can't list are dropped
    ['out-of-stock,inactive', 'out-of-stock'],
    ['inactive', 'active,out-of-stock'],
  ])('?status=%s lists %s', (asked, listed) => {
    expect(ownerListingStatuses(asked)).toBe(listed);
  });
});

describe('ProductController lists', () => {
  const service = {
    findAll: jest.fn((query: object) => query),
    ownsStore: jest.fn((storeId: string, userId: string) =>
      Promise.resolve(storeId === STORE && userId === OWNER),
    ),
  };
  const controller = new ProductController(service as never, {} as never);
  const as = (id: string) => ({ id }) as never;

  beforeEach(() => jest.clearAllMocks());

  describe('my listings', () => {
    it('includes sold-out products', () => {
      const query = controller.myListings({} as never, as(OWNER)) as never;

      expect(query).toMatchObject({
        userId: OWNER,
        status: 'active,out-of-stock',
      });
    });

    it('can show only the sold-out ones', () => {
      const query = controller.myListings(
        { status: 'out-of-stock' } as never,
        as(OWNER),
      ) as never;

      expect(query).toMatchObject({ status: 'out-of-stock' });
    });
  });

  describe('GET /products', () => {
    it("shows the owner their store's sold-out products", async () => {
      const query = await controller.findAll(
        { storeId: STORE } as never,
        as(OWNER),
      );

      expect(query).toMatchObject({ status: 'active,out-of-stock' });
    });

    it('shows the owner their own sold-out products by userId', async () => {
      const query = await controller.findAll(
        { userId: OWNER, status: 'out-of-stock' } as never,
        as(OWNER),
      );

      expect(query).toMatchObject({ status: 'out-of-stock' });
    });

    it.each([
      ['a buyer on the store page', { storeId: STORE }],
      ["a buyer on the seller's profile", { userId: OWNER }],
      ['a buyer asking for sold-out products', { status: 'out-of-stock' }],
      ['explore', {}],
    ])('shows only products on sale to %s', async (_who, query) => {
      const listed = await controller.findAll({ ...query } as never, as(OTHER));

      expect(listed).toMatchObject({ status: 'active' });
    });
  });
});

describe('TransferWalletDto minimum', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const transfer = (amount: number) =>
    pipe.transform(
      {
        recipientId: '11111111-1111-4111-8111-111111111111',
        amount,
        pin: '1234',
      },
      { type: 'body', metatype: TransferWalletDto },
    );
  const messages = (amount: number) =>
    transfer(amount).then(
      () => [],
      (error: { getResponse: () => { message: string[] } }) =>
        error.getResponse().message,
    );

  it('accepts ₦100 and up, in kobo', async () => {
    await expect(transfer(100)).resolves.toMatchObject({ amount: 10_000 });
    await expect(transfer(5000)).resolves.toMatchObject({ amount: 500_000 });
  });

  it.each([99.99, 50, 1])(
    'refuses ₦%s with the minimum in naira',
    async (amount) => {
      expect(await messages(amount)).toEqual([
        'Minimum transfer amount is ₦100',
      ]);
    },
  );

  it('gives the maximum in naira too', async () => {
    expect(await messages(10_000_001)).toEqual([
      'Maximum transfer amount is ₦10,000,000',
    ]);
  });
});
