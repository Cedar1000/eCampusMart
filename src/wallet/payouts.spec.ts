import { toTransferStatus } from './payouts';

describe("Paystack's transfer statuses", () => {
  it.each([
    ['otp', 'otp'],
    ['success', 'success'],
    ['reversed', 'reversed'],
    ['failed', 'failed'],
    ['rejected', 'failed'],
    ['abandoned', 'failed'],
    ['pending', 'pending'],
    ['received', 'pending'],
    ['processing', 'pending'],
    ['SUCCESS', 'success'],
  ])('reads %s as %s', (paystack, ours) => {
    expect(toTransferStatus(paystack)).toBe(ours);
  });

  it("doesn't guess at anything else", () => {
    expect(toTransferStatus('something-new')).toBeNull();
    expect(toTransferStatus(undefined)).toBeNull();
    expect(toTransferStatus({})).toBeNull();
  });
});
