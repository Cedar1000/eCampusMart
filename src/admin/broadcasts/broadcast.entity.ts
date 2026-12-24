import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';

export const BROADCAST_STATUSES = [
  'scheduled',
  'sending',
  'sent',
  'failed',
  'cancelled',
] as const;
export type BroadcastStatus = (typeof BROADCAST_STATUSES)[number];
export type BroadcastAudienceType = 'everyone' | 'campuses';

// A push message from eCampusMart to everyone or some campuses (admin issue
// #25). It's also saved in each recipient's Notifications list. Sent by
// BroadcastsSweep when it's due, or straight away for "send now"
@Entity('broadcast')
export class Broadcast extends BaseEntity {
  @Column({ type: 'varchar', length: 65 })
  title: string;

  @Column({ type: 'varchar', length: 240 })
  body: string;

  @Column({ type: 'varchar' })
  audienceType: BroadcastAudienceType;

  // For campuses: which
  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  campusIds: string[];

  @Index()
  @Column({ type: 'varchar', default: 'scheduled' })
  status: BroadcastStatus;

  // When it's due; null for "send now"
  @Index()
  @Column({ type: 'timestamptz', nullable: true })
  scheduledFor: Date | null;

  // When sending started, and when it finished
  @Column({ type: 'timestamptz', nullable: true })
  sendingAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  sentAt: Date | null;

  // People in the audience when it was sent, and how many of them had a
  // phone Expo accepted the push for
  @Column({ type: 'int', nullable: true })
  recipients: number | null;

  @Column({ type: 'int', nullable: true })
  delivered: number | null;

  @Column({ type: 'uuid' })
  createdById: string;

  @Column({ type: 'varchar' })
  createdByName: string;

  // Why sending failed, for staff
  @Column({ type: 'text', nullable: true })
  failure: string | null;
}
