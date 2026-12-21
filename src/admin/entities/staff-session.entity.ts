import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';

// One row per signed-in browser. The access token carries this row's id, so
// signing out ends this session only, and disabling a staff member can end all
// of theirs. There is no refresh token: a session lasts 8 hours
@Entity()
export class StaffSession extends BaseEntity {
  @Index()
  @Column()
  staffId: string;

  @Column({ type: 'timestamp' })
  expiresAt: Date;

  @Column({ type: 'timestamp', nullable: true })
  revokedAt: Date | null;

  @Column({ type: 'varchar', nullable: true })
  ip: string | null;

  @Column({ type: 'varchar', nullable: true })
  userAgent: string | null;
}
