export enum OrderStatus {
  // Waiting for the seller to accept
  PENDING = 'pending',
  // Being delivered, until its expiresAt
  ACCEPTED = 'accepted',
  // Refused by the seller while pending
  DECLINED = 'declined',
  COMPLETED = 'completed',
  CANCELLED = 'cancelled',
  EXPIRED = 'expired',
}

// Orders that can still be cancelled or expire
export const OPEN_ORDER_STATUSES = [OrderStatus.PENDING, OrderStatus.ACCEPTED];
