import { Column, Entity, Index } from 'typeorm';

import { BaseEntity } from 'src/common/base.entity';

export enum NotificationType {
  OFFER_RECEIVED = 'offer-received',
  OFFER_ACCEPTED = 'offer-accepted',
  ORDER_PLACED = 'order-placed',
  ORDER_ACCEPTED = 'order-accepted',
  ORDER_DECLINED = 'order-declined',
  ORDER_COMPLETED = 'order-completed',
  ORDER_CANCELLED = 'order-cancelled',
  REVIEW_PENDING = 'review-pending',
  REVIEW_RECEIVED = 'review-received',
  WALLET_FUNDED = 'wallet-funded',
  WALLET_DEBITED = 'wallet-debited',
  WALLET_REFUNDED = 'wallet-refunded',
  TRANSFER_RECEIVED = 'transfer-received',
  SUBSCRIPTION_UPDATED = 'subscription-updated',
  FREE_PLAN_ENDING = 'free-plan-ending',
  // A NIN check in review was settled; data.status is verified or declined
  KYC_UPDATED = 'kyc-updated',
  // Staff hid, unhid or removed one of the user's listings; data has kind,
  // listingId, action (hidden, unhidden or removed) and reason
  LISTING_MODERATED = 'listing-moderated',
  // eCampusMart staff credited or debited the wallet (admin issue #17); data
  // has reference, amount (naira) and direction (credit or debit)
  WALLET_ADJUSTED = 'wallet-adjusted',
  // A report the user made was decided (admin issue #21). Never says what
  // was done; data has reportId
  REPORT_REVIEWED = 'report-reviewed',
  // Staff warned the user after a report (admin issue #21); data has
  // reportId and about (listing, message, review or account)
  ACCOUNT_WARNED = 'account-warned',
  // A message from eCampusMart to everyone or some campuses (admin issue
  // #25); data has broadcastId
  BROADCAST = 'broadcast',
}

// What the app needs to open the notification's screen, e.g. { orderId } or
// { offerId, productId }. Amounts are in naira
export type NotificationData = Record<string, string | number | null>;

// A notification in the user's in-app list, e.g. "Offer accepted:
// ₦6,000 · Oraimo 20W fast charger · order ORD-2113 created"
@Entity('notification')
export class Notification extends BaseEntity {
  @Index()
  @Column()
  userId: string;

  @Column({ type: 'enum', enum: NotificationType })
  type: NotificationType;

  @Column()
  title: string;

  @Column({ type: 'text' })
  body: string;

  @Column({ type: 'jsonb', nullable: true })
  data: NotificationData | null;

  @Column({ default: false })
  isRead: boolean;
}
