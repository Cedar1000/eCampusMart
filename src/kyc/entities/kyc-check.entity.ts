import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';

// One NIN check sent to Didit, for the 3-a-day limit. A check that never
// reached NIMC is deleted, so it isn't counted
@Entity('kyc_check')
@Index(['userId', 'createdAt'])
export class KycCheck extends BaseEntity {
  @Column()
  userId: string;

  // 'pending' while Didit is answering, then the result
  @Column({ type: 'varchar', default: 'pending' })
  status: string;

  // Didit's request_id
  @Column({ type: 'varchar', nullable: true })
  requestId: string | null;
}
