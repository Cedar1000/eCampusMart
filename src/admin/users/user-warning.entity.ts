import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';

// A conduct warning staff gave a user (admin issue #21, from a report). The
// user is told with a standard notice; UserDetail.counts.warnings counts these
@Entity('user_warning')
export class UserWarning extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  userId: string;

  // Why, for staff. The user never sees it
  @Column({ type: 'text' })
  reason: string;

  // The report it was decided on, if any
  @Column({ type: 'uuid', nullable: true })
  reportId: string | null;

  @Column({ type: 'uuid' })
  staffId: string;

  @Column({ type: 'varchar' })
  staffName: string;
}
