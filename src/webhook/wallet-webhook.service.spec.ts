import { NotificationType } from 'src/notification/entities/notification.entity';
import { DataSource } from 'typeorm';

import {
  Transaction,
  TransactionStatus,
} from 'src/transaction/entities/transaction.entity';
import { WalletWebhookService } from './wallet-webhook.service';

jest.mock('utils/sendEmail', () =>
  jest.requireActual<object>('src/emails/send-email.mock'),
);
import sendEmail from 'utils/sendEmail';

const sentEmails = () =>
  (sendEmail as unknown as jest.Mock).mock.calls.map(
    ([email]: [{ to: string; subject: string; text: string }]) => email,
  );
const flush = () => new Promise((r) => setImmediate(r));

// Mimics Postgres: the conditional UPDATE only changes a row that is still unpaid
const createDatabase = () => {
  const row = {
    id: 'tx-1',
    walletId: 'wallet-1',
    reference: 'ref-1',
    amount: 1000000,
    currency: 'NGN',
    status: TransactionStatus.PENDING,
  } as Transaction;
  const wallet = { balance: 0 };

  const updateBuilder = (entity: string) => {
    const query = {
      params: {} as Record<string, unknown>,
      values: {} as Record<string, unknown>,
    };
    const builder = {
      set: (values: Record<string, unknown>) => {
        query.values = values;
        return builder;
      },
      where: (_sql: string, params: Record<string, unknown>) => {
        Object.assign(query.params, params);
        return builder;
      },
      setParameters: (params: Record<string, unknown>) => {
        Object.assign(query.params, params);
        return builder;
      },
      returning: () => builder,
      execute: () => {
        if (entity === 'Wallet') {
          wallet.balance += Number(query.params.amount);
          return {
            affected: 1,
            raw: [{ balance: String(wallet.balance), userId: 'user-1' }],
          };
        }

        const unpaid = query.params.unpaid as string[] | undefined;
        const changes = unpaid
          ? unpaid.includes(row.status)
          : row.status === query.params.pending;

        if (!changes) return { affected: 0, raw: [] };

        row.status = unpaid
          ? TransactionStatus.SUCCESS
          : TransactionStatus.FAILED;
        // A raw '"beforeBalance"' value copies that column
        if (typeof query.values.afterBalance === 'function') {
          row.afterBalance = row.beforeBalance;
        }
        return { affected: 1, raw: [] };
      },
    };
    return builder;
  };

  const manager = {
    findOne: jest.fn(() => ({ ...row })),
    update: jest.fn((_entity: unknown, _id: string, values: object) =>
      Object.assign(row, values),
    ),
    createQueryBuilder: () => ({
      update: (entity: { name: string }) => updateBuilder(entity.name),
    }),
  };

  const dataSource = {
    transaction: (run: (m: typeof manager) => unknown) => run(manager),
    createQueryBuilder: manager.createQueryBuilder,
    getRepository: () => ({
      findOne: () => ({ id: 'user-1', email: 'ada@b.com', firstName: 'Ada' }),
    }),
  } as unknown as DataSource;

  const push = { send: jest.fn() };
  const notifications = { create: jest.fn() };

  return {
    row,
    wallet,
    push,
    notifications,
    service: new WalletWebhookService(
      dataSource,
      push as never,
      notifications as never,
    ),
  };
};

const paid = { reference: 'ref-1', amount: 1000000, currency: 'NGN' };

describe('WalletWebhookService', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    (sendEmail as unknown as jest.Mock).mockClear();
  });

  it('emails the owner a receipt once, with the amount, balance and method', async () => {
    const { service } = createDatabase();
    const data = {
      ...paid,
      channel: 'bank_transfer',
      paid_at: '2026-10-13T15:08:00.000Z',
    };

    await service.handle('charge.success', data);
    await service.handle('charge.success', data);
    await flush();

    expect(sentEmails()).toHaveLength(1);
    const [email] = sentEmails();
    expect(email).toEqual(
      expect.objectContaining({
        to: 'ada@b.com',
        subject: 'Your wallet has been funded',
      }),
    );
    expect(email.text).toContain('Hi Ada');
    expect(email.text).toContain('₦10,000.00'); // the new balance
    expect(email.text).toContain('+₦10,000');
    expect(email.text).toContain('Bank transfer');
    expect(email.text).toContain('ref-1');
    expect(email.text).toContain('Oct 13, 2026 · 4:08 PM');
  });

  it('credits the wallet even when the receipt email fails', async () => {
    const { wallet, service } = createDatabase();
    (sendEmail as unknown as jest.Mock).mockImplementationOnce(() => {
      throw new Error('SMTP down');
    });

    await service.handle('charge.success', paid);
    await flush();

    expect(wallet.balance).toBe(1000000);
    expect(console.error).toHaveBeenCalledWith(
      'Wallet funded email failed',
      expect.any(Error),
    );
  });

  it('credits the wallet and records the real balances', async () => {
    const { row, wallet, service } = createDatabase();

    await service.handle('charge.success', paid);

    expect(row.status).toBe(TransactionStatus.SUCCESS);
    expect(wallet.balance).toBe(1000000);
    expect(row).toMatchObject({ beforeBalance: 0, afterBalance: 1000000 });
  });

  it('adds "Wallet funded" to the owner\'s notifications once', async () => {
    const { notifications, service } = createDatabase();

    await service.handle('charge.success', paid);
    await service.handle('charge.success', paid);

    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(notifications.create).toHaveBeenCalledWith({
      userId: 'user-1',
      type: NotificationType.WALLET_FUNDED,
      title: 'Wallet funded',
      body: "Paystack confirmed your ₦10,000 top-up. It's ready to spend.",
      data: { reference: 'ref-1', amount: 10000 },
    });
  });

  it('pushes the top-up to the wallet owner, in naira', async () => {
    const { push, service } = createDatabase();

    await service.handle('charge.success', paid);

    expect(push.send).toHaveBeenCalledWith(['user-1'], {
      title: 'Wallet funded',
      body: expect.stringContaining('10,000') as string,
      data: { type: 'wallet-funded', reference: 'ref-1', amount: 10000 },
    });
  });

  it('credits and pushes once when the webhook and verify settle it at the same time', async () => {
    const { wallet, push, service } = createDatabase();

    await Promise.all([
      service.handle('charge.success', paid),
      service.handle('charge.success', paid),
    ]);
    await service.handle('charge.success', paid);

    expect(wallet.balance).toBe(1000000);
    expect(push.send).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['amount', { ...paid, amount: 100 }],
    ['currency', { ...paid, currency: 'USD' }],
  ])("doesn't credit when the %s doesn't match", async (_field, data) => {
    const { row, wallet, service } = createDatabase();

    await service.handle('charge.success', data);

    expect(wallet.balance).toBe(0);
    expect(row.status).toBe(TransactionStatus.PENDING);
  });

  // Saved as pending with the balance it would have had if paid
  it('shows no change in balance on a failed top-up', async () => {
    const { row, wallet, service } = createDatabase();
    Object.assign(row, { beforeBalance: 75388, afterBalance: 75488 });

    await service.handle('charge.failed', paid);

    expect(row.status).toBe(TransactionStatus.FAILED);
    expect(row.afterBalance).toBe(75388);
    expect(wallet.balance).toBe(0);
  });

  it('never marks a credited top-up failed', async () => {
    const { row, service } = createDatabase();

    await service.handle('charge.success', paid);
    await service.handle('charge.failed', paid);

    expect(row.status).toBe(TransactionStatus.SUCCESS);
  });

  it('still credits a top-up paid after it was marked failed', async () => {
    const { row, wallet, service } = createDatabase();

    await service.handle('charge.failed', paid);
    await service.handle('charge.success', paid);

    expect(row.status).toBe(TransactionStatus.SUCCESS);
    expect(wallet.balance).toBe(1000000);
  });
});
