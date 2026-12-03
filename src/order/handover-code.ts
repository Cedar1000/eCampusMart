import { createHmac, timingSafeEqual } from 'crypto';

export const HANDOVER_CODE_PATTERN = /^\d{6}$/;

// Every 5 wrong codes lock the order's code for 30 minutes. After 20 in total
// it can't be used again, only the QR: an order can be open for days, so locks
// alone would leave the seller time to keep guessing
export const HANDOVER_CODE_ATTEMPTS_PER_LOCK = 5;
export const HANDOVER_CODE_LOCK_MS = 30 * 60 * 1000;
export const MAX_HANDOVER_CODE_ATTEMPTS = 20;

// The buyer's 6-digit code for an order, for when a rider delivers it. It's
// worked out from the order's id rather than saved: the order lists can be
// filtered by any column, so a seller could use a saved code's column to find it
export const getHandoverCode = (orderId: string) =>
  (
    createHmac('sha256', process.env.JWT_SECRET as string)
      .update(`order-handover-code:${orderId}`)
      .digest()
      .readUIntBE(0, 6) % 1_000_000
  )
    .toString()
    .padStart(6, '0');

export const isHandoverCode = (orderId: string, code: string) =>
  HANDOVER_CODE_PATTERN.test(code) &&
  timingSafeEqual(Buffer.from(code), Buffer.from(getHandoverCode(orderId)));
