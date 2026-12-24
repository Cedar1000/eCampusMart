import { Column, Entity, OneToMany } from 'typeorm';

import { BaseEntity } from 'src/common/base.entity';
import { DeliveryDurationUnit } from 'src/common/delivery-duration/delivery-duration';

import { ProductStoreCategory } from 'src/product-store-category/entities/product-store-category.entity';

@Entity()
export class ProductStore extends BaseEntity {
  @Column()
  userId?: string;

  @Column({ nullable: true })
  categoryId?: string;

  @Column()
  campusId?: string;

  @Column()
  name?: string;

  // Closed by staff (admin issue #15): its listings were deleted, it's hidden
  // from everyone else, and the owner can't change it or open another
  @Column({ type: 'timestamptz', nullable: true })
  closedAt?: Date | null;

  @Column({ type: 'text', nullable: true })
  closedReason?: string | null;

  // Which staff member: never sent to the app
  @Column({ type: 'uuid', nullable: true, select: false })
  closedById?: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true, select: false })
  closedByName?: string | null;

  @Column({ default: 0 })
  ratingsCount?: number;

  @Column({ default: 0 })
  unreadMessages: number;

  @Column({ default: false })
  isOnline: boolean;

  @Column({ nullable: true, type: 'float', default: 0 })
  ratingsAverage?: number;

  @Column({ nullable: true })
  address?: string;

  @Column({ nullable: true })
  description?: string;

  @Column({ nullable: true })
  logo?: string;

  @Column({ nullable: true })
  logoKey?: string;

  @Column({ nullable: true })
  banner?: string;

  @Column({ nullable: true })
  bannerKey?: string;

  // Null on stores created before delivery durations were added
  @Column({ type: 'int', nullable: true })
  deliveryDuration?: number | null;

  @Column({ type: 'enum', enum: DeliveryDurationUnit, nullable: true })
  deliveryDurationUnit?: DeliveryDurationUnit | null;

  @OneToMany(() => ProductStoreCategory, (category) => category.store)
  categories?: ProductStoreCategory[];
}
