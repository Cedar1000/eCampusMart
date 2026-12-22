import { Column, Entity } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';
import type { SupportTag } from 'src/support/entities/support-conversation.entity';

// A saved answer staff can paste into a support reply
@Entity()
export class CannedReply extends BaseEntity {
  @Column({ type: 'varchar', length: 80 })
  title: string;

  @Column({ type: 'text' })
  body: string;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  tags: SupportTag[];

  // The staff member who last saved it
  @Column({ type: 'uuid' })
  updatedById: string;
}
