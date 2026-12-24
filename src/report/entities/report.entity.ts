import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';
import type {
  ReportAction,
  ReportCategory,
  ReportListingKind,
  ReportOwnerType,
  ReportStatus,
  ReportTargetType,
} from '../report-rules';

// A user's report of a listing, a user or store, a chat message or a review
// (admin issue #18). It waits in the moderators' reports queue (admin issue
// #21) until someone decides it.
//
// What was reported is copied in (label, preview, rating) when the report is
// made, so the queue still shows it if it's later edited or deleted
@Entity('report')
@Index(['targetType', 'targetId', 'status'])
// One open report per reporter per thing: a repeat returns the first
@Index(
  'UQ_report_open_per_reporter',
  ['reporterId', 'targetType', 'targetId'],
  {
    unique: true,
    where: `"status" = 'open'`,
  },
)
export class Report extends BaseEntity {
  @Index()
  @Column({ type: 'uuid' })
  reporterId: string;

  @Column({ type: 'varchar' })
  targetType: ReportTargetType;

  // The listing, user or store, message or review
  @Column({ type: 'uuid' })
  targetId: string;

  // Listings only
  @Column({ type: 'varchar', nullable: true })
  listingKind: ReportListingKind | null;

  // Who it's against: the listing's owner, the user or store, the message's
  // sender or the review's author. A store when they acted as one
  @Column({ type: 'varchar' })
  ownerType: ReportOwnerType;

  @Index()
  @Column({ type: 'uuid' })
  ownerId: string;

  // The person behind ownerId: the store's owner for a store. Null if the
  // store has no owner any more
  @Index()
  @Column({ type: 'uuid', nullable: true })
  againstUserId: string | null;

  // Messages only: the chat it was sent in. Moderators may read only the
  // reported message and the messages around it
  @Column({ type: 'uuid', nullable: true })
  conversationId: string | null;

  @Column({ type: 'varchar' })
  category: ReportCategory;

  // The reporter's own words, if they added any
  @Column({ type: 'text', nullable: true })
  details: string | null;

  // A short title for the queue: the listing's title, the user's or store's
  // name, or who sent the message or wrote the review
  @Column({ type: 'varchar' })
  label: string;

  // The message's or review's text when it was reported
  @Column({ type: 'text', nullable: true })
  preview: string | null;

  // Reviews only: its stars
  @Column({ type: 'int', nullable: true })
  rating: number | null;

  @Index()
  @Column({ type: 'varchar', default: 'open' })
  status: ReportStatus;

  // When a moderator should have decided it by
  @Column({ type: 'timestamptz' })
  dueAt: Date;

  // The moderator working on it (admin issue #21). Staff names never reach
  // the app, which never reads reports anyway
  @Index()
  @Column({ type: 'uuid', nullable: true })
  assigneeId: string | null;

  @Column({ type: 'varchar', nullable: true })
  assigneeName: string | null;

  // The decision, once it's actioned or dismissed
  @Column({ type: 'varchar', nullable: true })
  resolvedAction: ReportAction | null;

  @Column({ type: 'text', nullable: true })
  resolutionReason: string | null;

  @Column({ type: 'uuid', nullable: true })
  resolvedById: string | null;

  @Column({ type: 'varchar', nullable: true })
  resolvedByName: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;
}
