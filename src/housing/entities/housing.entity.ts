import { BaseEntity } from 'src/common/base.entity';
import { BeforeInsert, Column, Entity, OneToMany } from 'typeorm';

import { HouseType } from '../enums/house-type.enum';
import { HousingImage } from './housing-image.entity';
import { randomInt } from 'crypto';
import { HousingStatus } from '../enums/housing-status.enum';

@Entity()
export class Housing extends BaseEntity {
  @Column()
  title: string;

  @Column({ type: 'enum', enum: HouseType })
  houseType: HouseType;

  // Set by the owner
  @Column({ type: 'enum', enum: HousingStatus, default: HousingStatus.ACTIVE })
  status: HousingStatus;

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

  // Optional: some campuses have no areas set up
  @Column({ nullable: true })
  locationId?: string;

  @Column()
  listingId: string;

  @Column()
  campusId: string;

  @Column()
  userId: string;

  @Column({ nullable: true })
  whoCanRent: string;

  @Column({ default: 0 })
  favoriteCount: number;

  @Column({ default: 0 })
  viewCount: number;

  @Column()
  description: string;

  @Column({ type: 'boolean', default: false })
  isNegotiable: boolean;

  @Column({ type: 'decimal', precision: 10, scale: 2 })
  price: number;

  @Column()
  pricePeriod: string;

  @OneToMany(() => HousingImage, (image) => image.housing)
  images: HousingImage[];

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
