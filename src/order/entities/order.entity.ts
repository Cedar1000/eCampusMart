import { BeforeInsert, Column, Entity } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';
import { DeliveryDurationUnit } from 'src/common/delivery-duration/delivery-duration';

import { OrderStatus } from '../enums/order-status.enum';
import { randomInt } from 'crypto';

export type OrderParty = 'buyer' | 'seller';

@Entity('order')
export class Order extends BaseEntity {
  @Column()
  sellerId: string;

  @Column()
  buyerId: string;

  @Column()
  productId: string;

  @Column({ nullable: true })
  offerId: string;

  @Column({ nullable: true })
  orderId: string;

  @Column({ default: false })
  isStoreOrder: boolean;

  @Column({ nullable: true })
  storeId: string;

  @Column({ nullable: true })
  qrCode: string;

  // Wrong handover codes the seller has entered for this order, and when the
  // latest lock ends. The code itself isn't saved (see handover-code.ts)
  @Column({ type: 'int', default: 0, select: false })
  handoverCodeAttempts: number;

  @Column({ type: 'timestamptz', nullable: true, select: false })
  handoverCodeLockedUntil: Date | null;

  // How many units were ordered; taken from the product's stock until the order
  // is cancelled or expires
  @Column({ default: 1 })
  quantity: number;

  // In kobo, 1 kobo = 0.01 naira: the price of all the units when ordered
  @Column()
  amount: number;

  @Column({ type: 'enum', enum: OrderStatus, default: OrderStatus.PENDING })
  status: OrderStatus;

  @Column({ type: 'text', nullable: true })
  metadata?: string;

  // Saved when ordered, so later changes to the product or store don't affect
  // it: the accepted offer's, else the product's, else its store's. If none was
  // set then, it's null until the seller accepts
  @Column({ type: 'int', nullable: true })
  deliveryDuration?: number | null;

  @Column({ type: 'enum', enum: DeliveryDurationUnit, nullable: true })
  deliveryDurationUnit?: DeliveryDurationUnit | null;

  // The seller must accept by then, or the order expires. Null on orders from
  // before it was added (see OrderExpirySweep)
  @Column({ type: 'timestamptz', nullable: true })
  acceptBy: Date | null;

  // Set from the delivery duration when the seller accepts; null until then
  @Column({ nullable: true })
  expiresAt: Date;

  // When each change happened, for the app's timeline (createdAt is when it
  // was placed). Null until it happens
  @Column({ type: 'timestamptz', nullable: true })
  acceptedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  declinedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  completedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  cancelledAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  expiredAt: Date | null;

  // Who cancelled: the buyer's user id, or the seller's (its store's id for a
  // store order). Null unless cancelled
  @Column({ type: 'varchar', nullable: true })
  cancelledBy: string | null;

  @Column({ type: 'varchar', nullable: true })
  cancelledByRole: OrderParty | null;

  // DELETE /orders/:id hides an expired order from that side's list only
  @Column({ default: false })
  hiddenBySeller: boolean;

  @Column({ default: false })
  hiddenByBuyer: boolean;

  @BeforeInsert()
  generateSlug() {
    this.orderId = `ORD-${this.generateListingSegment(4)}-${this.generateListingSegment(2)}`;
  }

  private generateListingSegment(length: number): string {
    const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

    return Array.from(
      { length },
      () => characters[randomInt(characters.length)],
    ).join('');
  }
}
export { OrderStatus };
