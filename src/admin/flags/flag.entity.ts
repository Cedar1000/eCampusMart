import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';
import type { FlagRule, FlagStatus, FlagSubjectType } from './flag-rules';

// Something the automatic checks think a moderator should look at (admin
// issue #23). Raised by FlagsSweep; dismissed by a moderator, or marked
// actioned when staff act on its subject (suspend, ban, warn, hide, remove,
// close)
@Entity('flag')
// One open flag per rule and subject
@Index('UQ_flag_open_per_subject', ['rule', 'subjectType', 'subjectId'], {
  unique: true,
  where: `"status" = 'open'`,
})
@Index(['subjectType', 'subjectId'])
export class Flag extends BaseEntity {
  @Index()
  @Column({ type: 'varchar' })
  rule: FlagRule;

  @Column({ type: 'varchar' })
  subjectType: FlagSubjectType;

  @Column({ type: 'uuid' })
  subjectId: string;

  // For a listing subject, its kind; for a store, product or service
  @Column({ type: 'varchar', nullable: true })
  subjectKind: string | null;

  // The person behind the subject, for their user page
  @Index()
  @Column({ type: 'uuid', nullable: true })
  subjectUserId: string | null;

  // A short title: the user's name or the listing's title, when raised
  @Column({ type: 'varchar' })
  label: string;

  // Why it was raised, e.g. "Account 2 days old listed an item for ₦450,000"
  @Column({ type: 'text' })
  details: string;

  @Index()
  @Column({ type: 'varchar', default: 'open' })
  status: FlagStatus;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  decidedById: string | null;

  @Column({ type: 'varchar', nullable: true })
  decidedByName: string | null;

  // The dismissal's reason, or the audit action that actioned it
  @Column({ type: 'text', nullable: true })
  decision: string | null;
}
