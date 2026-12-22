import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';

export enum SupportStatus {
  OPEN = 'open',
  WAITING_ON_USER = 'waiting_on_user',
  RESOLVED = 'resolved',
}

export const SUPPORT_TAGS = [
  'wallet',
  'order',
  'kyc',
  'account',
  'listing',
  'other',
] as const;
export type SupportTag = (typeof SUPPORT_TAGS)[number];

// Marks a chat conversation as a support conversation: one with the official
// Support account. Staff triage it with a status, tags and an assignee
@Entity()
export class SupportConversation extends BaseEntity {
  @Index({ unique: true })
  @Column({ type: 'uuid' })
  conversationId: string;

  // The chat participant talking to Support: the user, or one of their stores
  @Column()
  participantId: string;

  // The user behind the participant (a store's owner)
  @Index()
  @Column({ type: 'uuid' })
  userId: string;

  @Index()
  @Column({ type: 'enum', enum: SupportStatus, default: SupportStatus.OPEN })
  status: SupportStatus;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  tags: SupportTag[];

  // A staff member
  @Index()
  @Column({ type: 'uuid', nullable: true })
  assigneeId: string | null;

  // What the user opened support from, if anything. Each time they open it
  // from somewhere new, this is replaced
  @Column({ type: 'uuid', nullable: true })
  orderId: string | null;

  @Column({ type: 'uuid', nullable: true })
  transactionId: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  screen: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  firstReplyAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  // The newest message either way, so the inbox sorts by activity
  @Index()
  @Column({ type: 'timestamptz', nullable: true })
  lastMessageAt: Date | null;
}
