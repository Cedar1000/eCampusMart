import { Column, Entity, ManyToOne } from 'typeorm';

import { Product } from './product.entity';
import { BaseEntity } from 'src/common/base.entity';
import type { ListingMediaType } from 'src/common/listing-media/listing-media';

@Entity()
export class ProductImage extends BaseEntity {
  @Column()
  url: string;

  @Column()
  key: string;

  @Column()
  productId: string;

  @Column({ default: false })
  isCoverImage: boolean;

  // 'video' for a listing video; the cover is always a photo
  @Column({ type: 'varchar', default: 'image' })
  type: ListingMediaType;

  // Videos only: whole seconds, at most 60
  @Column({ type: 'int', nullable: true })
  duration: number | null;

  // Videos only: the poster frame's URL
  @Column({ type: 'varchar', nullable: true })
  thumbnail: string | null;

  @ManyToOne(() => Product, (product) => product.images, {
    onDelete: 'CASCADE',
  })
  product: Product;
}
