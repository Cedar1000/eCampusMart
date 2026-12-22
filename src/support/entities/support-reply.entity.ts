import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';

// Which staff member sent a support reply. The user sees every reply from
// the Support account; this stays in the back office
@Entity()
export class SupportReply extends BaseEntity {
  @Index({ unique: true })
  @Column({ type: 'uuid' })
  messageId: string;

  @Index()
  @Column({ type: 'uuid' })
  conversationId: string;

  @Column({ type: 'uuid' })
  staffId: string;

  @Column({ type: 'uuid', nullable: true })
  cannedReplyId: string | null;
}
