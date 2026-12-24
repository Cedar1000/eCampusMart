import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';

export type BlockTargetType = 'user' | 'product-store' | 'service-store';

// One user blocking another (admin issue #19). Blocking works both ways:
// neither can message the other or see the other's listings.
//
// A block is on the person: blocking one of their stores blocks them and all
// their stores. targetType and targetId are what the blocker tapped, so their
// block list shows the name they know
@Entity('user_block')
@Index(['blockerId', 'blockedId'], { unique: true })
export class UserBlock extends BaseEntity {
  @Column({ type: 'uuid' })
  blockerId: string;

  @Index()
  @Column({ type: 'uuid' })
  blockedId: string;

  @Column({ type: 'varchar' })
  targetType: BlockTargetType;

  @Column({ type: 'uuid' })
  targetId: string;
}
