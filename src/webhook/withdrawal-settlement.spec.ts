import {
  Transaction,
  TransactionDescription,
  TransactionStatus,
} from 'src/transaction/entities/transaction.entity';
import { Wallet } from 'src/wallet/entities/wallet.entity';
import { WalletWebhookService } from './wallet-webhook.service';

// A withdrawal of ₦5,000 already taken from a ₦20,000 wallet (now ₦15,000)
const setup = (status = TransactionStatus.PENDING) => {
  const withdrawal = {
    id: 'tx-1',
    walletId: 'wallet-1',
    reference: 'wd-1',
    amount: 500000,
    description: TransactionDescription.WITHDRAW,
    status,
    beforeBalance: 2000000,
    afterBalance: 1500000,
  } as Transaction;
  const wallet = { id: 'wallet-1', userId: 'user-1', balance: 1500000 };
  const manager = {
    findOne: jest.fn((entity: unknown) =>
      entity === Transaction ? withdrawal : entity === Wallet ? wallet : null,
    ),
    save: jest.fn(),
    // Paystack's transfer status on the attempt and the withdrawal (admin #16)
    update: jest.fn(),
    createQueryBuilder: () => {
      const query = {
        update: () => query,
        set: () => query,
        where: () => query,
        execute: jest.fn(),
      };
      return query;
    },
  };
  const push = { send: jest.fn() };
  const service = new WalletWebhookService(
    {
      transaction: (run: (m: typeof manager) => unknown) => run(manager),
    } as never,
    push as never,
    { create: jest.fn() } as never,
  );

  return { withdrawal, wallet, push, service };
};

describe('withdrawal settlement', () => {
  it('marks a payout sent and pushes the user', async () => {
    const { withdrawal, wallet, push, service } = setup();

    await service.handle('transfer.success', { reference: 'wd-1' });

    expect(withdrawal.status).toBe(TransactionStatus.SUCCESS);
    expect(wallet.balance).toBe(1500000);
    expect(push.send).toHaveBeenCalledWith(['user-1'], {
      title: 'Withdrawal successful',
      body: '₦5,000 was sent to your bank account',
      data: {
        type: 'wallet-withdrawal-success',
        reference: 'wd-1',
        amount: 5000,
      },
    });
  });

  it.each([
    ['transfer.failed', false],
    ['transfer.reversed', true],
  ])(
    'on %s gives the money back, shows no change, and pushes the user',
    async (event, reversed) => {
      const { withdrawal, wallet, push, service } = setup();

      await service.handle(event, { reference: 'wd-1' });

      expect(withdrawal.status).toBe(TransactionStatus.FAILED);
      expect(wallet.balance).toBe(2000000);
      expect(withdrawal).toMatchObject({
        beforeBalance: 2000000,
        afterBalance: 2000000,
      });
      expect(push.send).toHaveBeenCalledWith(['user-1'], {
        title: 'Withdrawal failed',
        body: "₦5,000 couldn't be sent to your bank, so it's back in your wallet",
        data: {
          type: 'wallet-withdrawal-failed',
          reference: 'wd-1',
          amount: 5000,
          reversed,
        },
      });
    },
  );

  it('reverses a payout that had already succeeded', async () => {
    const { withdrawal, wallet, service } = setup(TransactionStatus.SUCCESS);

    await service.handle('transfer.reversed', { reference: 'wd-1' });

    expect(withdrawal.status).toBe(TransactionStatus.FAILED);
    expect(wallet.balance).toBe(2000000);
  });

  it('ignores a repeated failure, without refunding or pushing twice', async () => {
    const { wallet, push, service } = setup(TransactionStatus.FAILED);

    await service.handle('transfer.failed', { reference: 'wd-1' });

    expect(wallet.balance).toBe(1500000);
    expect(push.send).not.toHaveBeenCalled();
  });
});
