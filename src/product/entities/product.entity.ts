import {
  BeforeInsert,
  Column,
  Entity,
  ManyToOne,
  OneToMany,
  JoinColumn,
} from 'typeorm';
import { randomInt } from 'crypto';

import slugify from 'slugify';

import { BaseEntity } from 'src/common/base.entity';
import { DeliveryDurationUnit } from 'src/common/delivery-duration/delivery-duration';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { ProductImage } from './product-image.entity';
import { ProductStatus } from '../enums/product-status.enum';
import { ProductCondition } from '../enums/product-condition.enum';
import { ProductCategory } from 'src/product-category/entities/product-category.entity';

import { ProductStoreCategory } from 'src/product-store-category/entities/product-store-category.entity';

@Entity()
export class Product extends BaseEntity {
  @Column()
  name: string;

  @Column()
  userId: string;

  @Column()
  description: string;

  @Column({ nullable: true })
  campusId: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
  })
  price: number;

  @Column({ default: 1 })
  quantity: number;

  @Column({ default: 0 })
  viewCount: number;

  @Column({ default: 0 })
  favoriteCount: number;

  @Column()
  slug: string;

  @Column({ default: false })
  isStoreProduct: boolean;

  // Whether buyers can negotiate the price
  @Column({ default: true })
  isNegotiable: boolean;

  @Column({ nullable: true })
  storeCategoryId: string;

  @Column({ nullable: true })
  categoryId: string;

  @Column({ nullable: true })
  storeId: string;

  @Column()
  listingId: string;

  @Column({ type: 'enum', enum: ProductStatus, default: ProductStatus.ACTIVE })
  status: ProductStatus;

  // Hidden from everyone else while the owner is suspended or banned, without
  // touching the owner's own status (admin issue #13)
  @Column({ default: false })
  ownerSuspended: boolean;

  // Set by staff (admin issue #14). Anything but 'visible' is hidden from
  // everyone but the owner, who sees the reason. 'removed' can't be undone or
  // changed by the owner
  @Column({ type: 'varchar', default: 'visible' })
  moderationStatus: 'visible' | 'hidden' | 'removed';

  @Column({ type: 'text', nullable: true })
  moderationReason: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  moderatedAt: Date | null;

  // Which staff member: never sent to the app
  @Column({ type: 'uuid', nullable: true, select: false })
  moderatedById: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true, select: false })
  moderatedByName: string | null;

  @Column({
    type: 'enum',
    enum: ProductCondition,
    default: ProductCondition.BRAND_NEW,
    nullable: true,
  })
  condition: ProductCondition;

  // Null on products created before delivery durations were added
  @Column({ type: 'int', nullable: true })
  deliveryDuration?: number | null;

  @Column({ type: 'enum', enum: DeliveryDurationUnit, nullable: true })
  deliveryDurationUnit?: DeliveryDurationUnit | null;

  @ManyToOne(() => ProductCategory, (category) => category.products)
  category: ProductCategory;

  @ManyToOne(() => ProductStoreCategory, (category) => category.products)
  storeCategory: ProductStoreCategory;

  @ManyToOne(() => ProductStore, { createForeignKeyConstraints: false })
  @JoinColumn({ name: 'storeId' })
  store: ProductStore;

  @OneToMany(() => ProductImage, (image) => image.product)
  images: ProductImage[];

  @BeforeInsert()
  generateSlug() {
    this.slug = slugify(this.name, { lower: true });
    this.listingId = `LST-${this.generateListingSegment(4)}-${this.generateListingSegment(2)}`;
  }

  private generateListingSegment(length: number): string {
    const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

    return Array.from(
      { length },
      () => characters[randomInt(characters.length)],
    ).join('');
  }
}
