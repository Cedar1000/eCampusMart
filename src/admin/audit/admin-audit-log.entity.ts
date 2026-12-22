import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

// The contract's AuditTargetType, plus canned_reply (support's saved answers)
export const AUDIT_TARGET_TYPES = [
  'user',
  'store',
  'listing',
  'order',
  'transaction',
  'wallet_adjustment',
  'report',
  'review',
  'flag',
  'support_conversation',
  'canned_reply',
  'staff',
  'campus',
  'campus_location',
  'category',
  'fees',
  'subscription_plan',
  'app_config',
  'help_article',
  'broadcast',
  'reconciliation',
  'export',
] as const;
export type AuditTargetType = (typeof AUDIT_TARGET_TYPES)[number];

// One admin action: who did what to which target, why, and what changed.
// Append-only: there's no updatedAt, nothing in the code edits or deletes a
// row, and a database trigger refuses UPDATE, DELETE and TRUNCATE (see
// AdminAuditService.onApplicationBootstrap). The actor's name and role are
// copied in, so the entry still reads right after the staff member changes
@Entity('admin_audit_log')
@Index(['targetType', 'targetId'])
export class AdminAuditLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Index()
  @Column({ type: 'uuid' })
  actorId: string;

  @Column({ type: 'varchar', length: 120 })
  actorName: string;

  @Column({ type: 'varchar', length: 20 })
  actorRole: string;

  // "<target>.<verb>", e.g. "user.suspend"
  @Index()
  @Column({ type: 'varchar', length: 100 })
  action: string;

  @Column({ type: 'varchar', length: 40 })
  targetType: AuditTargetType;

  @Column({ type: 'varchar', length: 100 })
  targetId: string;

  // A readable name for the target when it was changed, e.g. the user's name
  @Column({ type: 'varchar', length: 200, nullable: true })
  targetLabel: string | null;

  @Column({ type: 'text', nullable: true })
  reason: string | null;

  @Column({ type: 'jsonb', nullable: true })
  before: Record<string, unknown> | null;

  @Column({ type: 'jsonb', nullable: true })
  after: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  ip: string | null;
}
