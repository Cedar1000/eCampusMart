import { BeforeInsert, Column, Entity, ManyToOne, OneToMany } from 'typeorm';

import { randomInt } from 'crypto';

import { BaseEntity } from 'src/common/base.entity';
import { ServiceCategory } from 'src/service-category/entities/service-category.entity';
import { ServiceImage } from './service-image.entity';
import { PriceUnit } from '../enums/price.enum';
import { ServiceStatus } from '../enums/service-status.enum';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';

@Entity()
export class Service extends BaseEntity {
  @Column()
  title?: string;

  @Column()
  ownerId?: string;

  @Column()
  categoryId?: string;

  @Column({ nullable: true })
  locationId?: string;

  @Column({ nullable: true })
  location?: string;

  @Column({ nullable: true })
  description?: string;

  @Column({ default: true })
  isNegotiable?: boolean;

  // Listed on Explore: follows the store's free month or paid plan
  @Column({ nullable: true })
  isActive: boolean;

  // Set by the seller
  @Column({ type: 'enum', enum: ServiceStatus, default: ServiceStatus.ACTIVE })
  status: ServiceStatus;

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

  @Column()
  campusId?: string;

  @Column()
  storeId?: string;

  @Column({ default: 0 })
  favoriteCount?: number;

  @Column({ default: 0 })
  viewCount?: number;

  @Column()
  listingId?: string;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
  })
  price?: number;

  @Column({ type: 'enum', enum: PriceUnit })
  priceUnit?: PriceUnit;

  @ManyToOne(() => ServiceCategory, (category) => category.services)
  category?: ServiceCategory;

  @ManyToOne(() => ServiceStore, (store) => store.services, {
    onDelete: 'CASCADE',
  })
  store?: ServiceStore;

  @OneToMany(() => ServiceImage, (image) => image.service)
  images?: ServiceImage[];

  @BeforeInsert()
  generateSlug() {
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
