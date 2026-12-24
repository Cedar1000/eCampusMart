import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { NotificationType } from 'src/notification/entities/notification.entity';
import {
  Transaction,
  TransactionDescription,
  TransactionType,
} from 'src/transaction/entities/transaction.entity';
import { Wallet } from 'src/wallet/entities/wallet.entity';

import { RestockProductDto } from './dto/restock-product.dto';
import { ProductController } from './product.controller';
import { ProductService } from './product.service';

const USER = 'user-1';
const PRODUCT = 'product-1';

describe('RestockProductDto', () => {
  const errors = async (body: object) =>
    (await validate(plainToInstance(RestockProductDto, body))).flatMap((e) =>
      Object.values(e.constraints ?? {}),
    );

  it('accepts a whole number of units', async () => {
    expect(await errors({ quantity: 5 })).toEqual([]);
  });

  it.each([
    [{}, 'quantity must be a whole number'],
    [{ quantity: 0 }, 'quantity must be at least 1'],
    [{ quantity: -3 }, 'quantity must be at least 1'],
    [{ quantity: 1.5 }, 'quantity must be a whole number'],
    [{ quantity: '5' }, 'quantity must be a whole number'],
    [{ quantity: 10_001 }, "quantity can't be more than 10000"],
  ])('refuses %j', async (body, message) => {
    expect(await errors(body)).toContain(message);
  });
});

describe('ProductService.restock', () => {
  let wallet: { id: string; balance: number; currency: string };
  let product: { id: string; userId: string; quantity: number };
  let affected: number;
  let saved: { entity: unknown; row: Record<string, unknown> }[];
  let notifications: { create: jest.Mock };
  let service: ProductService;

  beforeEach(() => {
    wallet = { id: 'wallet-1', balance: 50_000, currency: 'NGN' };
    product = { id: PRODUCT, userId: USER, quantity: 2 };
    affected = 1;
    saved = [];
    notifications = { create: jest.fn() };

    const update = { set: jest.fn(), where: jest.fn(), execute: jest.fn() };
    update.set.mockReturnValue(update);
    update.where.mockReturnValue(update);
    update.execute.mockImplementation(() => ({ affected }));

    const manager = {
      findOne: jest.fn((entity: unknown) =>
        entity === Wallet ? wallet : product,
      ),
      findOneOrFail: jest.fn(() => product),
      createQueryBuilder: () => ({ update: () => update }),
      create: (_entity: unknown, row: object) => ({ ...row }),
      save: jest.fn((entity: unknown, row: Record<string, unknown>) => {
        saved.push({ entity, row });
        return row;
      }),
    };
    const dataSource = {
      transaction: (work: (m: typeof manager) => unknown) => work(manager),
    };

    service = new ProductService(
      // Not a removed listing (admin issue #14)
      { existsBy: jest.fn().mockResolvedValue(false) } as never,
      {} as never,
      {} as never,
      dataSource as never,
      {} as never,
      notifications as never,
      // The default fees (admin issue #24)
      {
        current: () =>
          Promise.resolve({
            productPerUnit: 10000,
            servicePerListing: 0,
            housingPerListing: 50000,
          }),
      } as never,
    );
  });

  it('charges ₦100 a unit and records a restock debit', async () => {
    const result = await service.restock(PRODUCT, USER, 3);

    // 3 units × ₦100, in kobo
    expect(wallet.balance).toBe(20_000);
    const transaction = saved.find((s) => s.entity === Transaction)?.row;
    expect(transaction).toMatchObject({
      walletId: 'wallet-1',
      amount: 30_000,
      type: TransactionType.DEBIT,
      description: TransactionDescription.RESTOCK,
      beforeBalance: 50_000,
      afterBalance: 20_000,
    });
    expect(result.transaction).toMatchObject({ amount: 300, quantity: 3 });
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: USER,
        type: NotificationType.WALLET_DEBITED,
        data: expect.objectContaining({
          amount: 300,
          productId: PRODUCT,
        }) as object,
      }),
    );
  });

  it('refuses without enough balance, and changes nothing', async () => {
    wallet.balance = 29_999;

    await expect(service.restock(PRODUCT, USER, 3)).rejects.toThrow(
      'Insufficient wallet balance to restock product',
    );
    expect(saved).toEqual([]);
    expect(notifications.create).not.toHaveBeenCalled();
  });

  it("refuses a product that can't be restocked, without charging", async () => {
    affected = 0;

    await expect(service.restock(PRODUCT, USER, 1)).rejects.toThrow(
      BadRequestException,
    );
    expect(wallet.balance).toBe(50_000);
    expect(saved).toEqual([]);
  });

  it("refuses someone else's product, without charging", async () => {
    affected = 0;
    product.userId = 'someone-else';

    await expect(service.restock(PRODUCT, USER, 1)).rejects.toThrow(
      ForbiddenException,
    );
    expect(saved).toEqual([]);
  });
});

describe('ProductController', () => {
  const service = { update: jest.fn(), restock: jest.fn() };
  const controller = new ProductController(service as never, {} as never);

  beforeEach(() => jest.clearAllMocks());

  it("doesn't let a product edit change its quantity", () => {
    expect(() => controller.update(PRODUCT, { quantity: 50 })).toThrow(
      'quantity can only be changed by restocking',
    );
    expect(service.update).not.toHaveBeenCalled();
  });

  it('still allows other edits', async () => {
    await controller.update(PRODUCT, { name: 'Shoes' });

    expect(service.update).toHaveBeenCalledWith(PRODUCT, { name: 'Shoes' });
  });

  it('restocks as the logged-in user', async () => {
    await controller.restock(PRODUCT, { quantity: 4 }, { id: USER } as never);

    expect(service.restock).toHaveBeenCalledWith(PRODUCT, USER, 4);
  });
});
