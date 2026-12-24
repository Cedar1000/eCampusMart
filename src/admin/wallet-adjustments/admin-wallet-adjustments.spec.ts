import {
  AdminWalletAdjustmentsService,
  adjustmentNotice,
  nairaText,
} from './admin-wallet-adjustments.service';
import type { WalletAdjustment } from './wallet-adjustment.entity';

const actor = (id: string) => ({
  staff: { id, name: `Staff ${id}`, role: 'finance' },
  ip: null,
});

// Runs one decision against a fake adjustment, as far as the checks go
type Pending = (
  manager: unknown,
  id: string,
  decision: string,
  actor: unknown,
) => Promise<unknown>;

const decide = (
  decision: 'approve' | 'reject' | 'cancel',
  by: string,
  adjustment: Partial<WalletAdjustment> = {},
) => {
  const row = {
    id: 'adj-1',
    status: 'pending_approval',
    requestedById: 'asker',
    ...adjustment,
  };
  const manager = {
    findOne: jest.fn().mockResolvedValue(row),
  };
  const service = new AdminWalletAdjustmentsService(
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  // Called as a method, so it keeps its this
  return (service as unknown as { pending: Pending }).pending(
    manager,
    row.id,
    decision,
    actor(by),
  );
};

const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'ok',
    (error: { getResponse: () => { code: string } }) =>
      error.getResponse().code,
  );

describe('wallet adjustments', () => {
  it('formats amounts as the contract does', () => {
    expect(nairaText(450000)).toBe('₦4,500.00');
    expect(nairaText(1)).toBe('₦0.01');
  });

  it("tells the user what happened, without staff's reason", () => {
    expect(adjustmentNotice('credit', 250000)).toEqual({
      title: 'Money added to your wallet',
      body: 'eCampusMart added ₦2,500.00 to your wallet.',
    });
    expect(adjustmentNotice('debit', 250000).body).toBe(
      'eCampusMart deducted ₦2,500.00 from your wallet. Contact support if you have questions.',
    );
  });

  it('needs a second person to approve or reject', async () => {
    expect(await codeOf(decide('approve', 'asker'))).toBe(
      'SELF_APPROVAL_FORBIDDEN',
    );
    expect(await codeOf(decide('reject', 'asker'))).toBe(
      'SELF_APPROVAL_FORBIDDEN',
    );
    expect(await codeOf(decide('approve', 'other'))).toBe('ok');
    expect(await codeOf(decide('reject', 'other'))).toBe('ok');
  });

  it('lets only the requester withdraw it', async () => {
    expect(await codeOf(decide('cancel', 'asker'))).toBe('ok');
    expect(await codeOf(decide('cancel', 'other'))).toBe('ROLE_FORBIDDEN');
  });

  it('refuses one already decided', async () => {
    for (const status of ['applied', 'rejected', 'cancelled'] as const) {
      expect(await codeOf(decide('approve', 'other', { status }))).toBe(
        'ALREADY_DECIDED',
      );
    }
  });
});
