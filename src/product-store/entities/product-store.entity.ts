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
