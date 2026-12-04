import { BadRequestException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';

import { NotificationType } from 'src/notification/entities/notification.entity';

import { WalletService } from './wallet.service';

const SENDER = 'sender-1';
const RECIPIENT = 'recipient-1';

describe('WalletService transfer notifications', () => {
  let wallets: {
    id: string;
    userId: string;
    balance: number;
    currency: string;
  }[];
  let notifications: { create: jest.Mock };
  let push: { send: jest.Mock };
  let manager: { save: jest.Mock };
  let service: WalletService;

  beforeEach(() => {
    wallets = [
      { id: 'w-1', userId: SENDER, balance: 1_000_000, currency: 'NGN' },
      { id: 'w-2', userId: RECIPIENT, balance: 0, currency: 'NGN' },
    ];
    notifications = { create: jest.fn() };
    push = { send: jest.fn() };

    const users = {
      findOne: jest.fn(
        ({ where }: { where: { id: string } }) =>
          ({
            [SENDER]: { id: SENDER, firstName: 'Ada', lastName: 'Obi' },
            [RECIPIENT]: { id: RECIPIENT, firstName: 'Ben', lastName: 'Eze' },
          })[where.id] ?? null,
      ),
    };

    const query = {
      where: () => query,
      orderBy: () => query,
      setLock: () => query,
      getMany: () => wallets,
    };
    const fullManager = {
      getRepository: () => ({ createQueryBuilder: () => query }),
      create: (_entity: unknown, row: object) => ({ ...row }),
      save: jest.fn(),
    };
    manager = fullManager;
    const dataSource = {
      transaction: (work: (m: typeof fullManager) => unknown) =>
        work(fullManager),
    };

    service = new WalletService(
      {} as never,
      {} as never,
      users as never,
      {} as never,
      {} as never,
      dataSource as never,
      notifications as never,
      push as never,
    );
    jest
      .spyOn(
        service as unknown as { verifyTransactionPin: () => Promise<void> },
        'verifyTransactionPin',
      )
      .mockResolvedValue(undefined);
  });

  it('tells the recipient in their list and with a push', async () => {
    // ₦5,000, in kobo as the DTO turns it
    const result = await service.transferToUser(
      SENDER,
      RECIPIENT,
      500_000,
      '1234',
    );

    expect(result).toMatchObject({ status: 'success', data: { amount: 5000 } });

    const expected = {
      amount: 5000,
      senderId: SENDER,
      senderName: 'Ada Obi',
    };
    expect(notifications.create).toHaveBeenCalledWith({
      userId: RECIPIENT,
      type: NotificationType.TRANSFER_RECEIVED,
      title: 'Money received',
      body: 'Ada Obi sent you ₦5,000.',
      data: expect.objectContaining(expected) as object,
    });
    expect(push.send).toHaveBeenCalledWith([RECIPIENT], {
      title: 'Money received',
      body: 'Ada Obi sent you ₦5,000.',
      data: expect.objectContaining({
        type: 'transfer-received',
        ...expected,
      }) as object,
    });
  });

  it("uses the recipient's credit reference, not the sender's", async () => {
    await service.transferToUser(SENDER, RECIPIENT, 500_000, '1234');

    // The second save is [debit, credit]
    const [, [[debit, credit]]] = manager.save.mock.calls as [
      unknown,
      [[{ reference: string }, { reference: string }]],
    ];
    const [[notification]] = notifications.create.mock.calls as [
      [{ data: { reference: string } }],
    ];
    expect(notification.data.reference).toBe(credit.reference);
    expect(notification.data.reference).not.toBe(debit.reference);
  });

  it("doesn't notify anyone when the transfer is refused", async () => {
    wallets[0].balance = 100;

    await expect(
      service.transferToUser(SENDER, RECIPIENT, 500_000, '1234'),
    ).rejects.toThrow(BadRequestException);

    expect(notifications.create).not.toHaveBeenCalled();
    expect(push.send).not.toHaveBeenCalled();
  });
});

describe('WalletService wrong PIN', () => {
  const userId = 'user-1';
  const make = (user: object) => {
    const builder = {
      addSelect: () => builder,
      where: () => builder,
      getOne: () => user,
    };
    const users = { createQueryBuilder: () => builder, update: jest.fn() };
    return new WalletService(
      {} as never,
      {} as never,
      users as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  };

  // A 401 would sign the user out of the app
  it('returns 400, not 401, for a wrong transaction PIN', async () => {
    const service = make({
      id: userId,
      transactionPinHash: await bcrypt.hash('1234', 4),
      transactionPinAttempts: 0,
    });

    await expect(service.verifyTransactionPin(userId, '9999')).rejects.toThrow(
      new BadRequestException('Transaction PIN is incorrect'),
    );
  });

  it('returns 400, not 401, for a wrong PIN reset code', async () => {
    const service = make({
      id: userId,
      pinOtp: 123456,
      pinOtpExpiration: new Date(Date.now() + 60_000),
      pinOtpAttempts: 0,
    });

    await expect(service.verifyPinOtp(userId, '654321')).rejects.toThrow(
      new BadRequestException('PIN reset code is incorrect'),
    );
  });
});
