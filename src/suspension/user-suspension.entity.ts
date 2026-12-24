import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';

export type SuspensionKind = 'suspension' | 'ban';

// One suspension or ban of a user by staff (admin issue #13). It's current
// until it's lifted, or, for a suspension with an end, until `until` passes.
// Lifted rows are kept, so the history stays
@Entity('user_suspension')
@Index(['userId', 'liftedAt'])
export class UserSuspension extends BaseEntity {
  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar' })
  kind: SuspensionKind;

  @Column({ type: 'text' })
  reason: string;

  // Shown on the app's "account suspended" screen; null for the generic text
  @Column({ type: 'text', nullable: true })
  messageToUser: string | null;

  // Null: until lifted. Always null for a ban
  @Column({ type: 'timestamptz', nullable: true })
  until: Date | null;

  @Column({ type: 'uuid' })
  staffId: string;

  @Column({ type: 'varchar', length: 120 })
  staffName: string;

  @Column({ type: 'timestamptz', nullable: true })
  liftedAt: Date | null;

  // Null when it ended on its own (`until` passed)
  @Column({ type: 'uuid', nullable: true })
  liftedById: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  liftedByName: string | null;

  @Column({ type: 'text', nullable: true })
  liftReason: string | null;
}
