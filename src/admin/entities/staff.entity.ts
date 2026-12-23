import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from 'src/common/base.entity';

export enum StaffRole {
  SUPPORT = 'support',
  MODERATOR = 'moderator',
  FINANCE = 'finance',
  SUPER_ADMIN = 'super_admin',
}

export enum StaffStatus {
  // Created, but hasn't finished their first sign-in (two-factor enrolment)
  INVITED = 'invited',
  ACTIVE = 'active',
  DISABLED = 'disabled',
}

// Admin back-office accounts. Kept apart from app users on purpose: a staff
// account can't place orders or hold a wallet, and a user token never works on
// /admin/*
@Entity()
export class Staff extends BaseEntity {
  @Column()
  name: string;

  // Stored lowercase
  @Column({ unique: true })
  email: string;

  // Null for an invited staff member until they set one from the invite link
  @Column({ type: 'varchar', nullable: true, select: false })
  passwordHash: string | null;

  // SHA-256 of the invite link's token (the link itself is only in the email),
  // and when it stops working. Cleared once the password is set
  @Index({ unique: true, where: '"inviteTokenHash" IS NOT NULL' })
  @Column({ type: 'varchar', nullable: true, select: false })
  inviteTokenHash: string | null;

  @Column({ type: 'timestamp', nullable: true, select: false })
  inviteExpiresAt: Date | null;

  @Column({ type: 'enum', enum: StaffRole })
  role: StaffRole;

  @Column({ type: 'enum', enum: StaffStatus, default: StaffStatus.INVITED })
  status: StaffStatus;

  // Authenticator secret, encrypted (see totp.ts). Pending until the first code
  // from it is accepted, so a half-finished enrolment never locks anyone out
  @Column({ type: 'varchar', nullable: true, select: false })
  totpSecret: string | null;

  @Column({ type: 'varchar', nullable: true, select: false })
  pendingTotpSecret: string | null;

  // The last 30-second step a code was accepted for, so a code can't be used twice
  @Column({ type: 'bigint', nullable: true, select: false })
  lastTotpStep: string | null;

  @Column({ default: false })
  twoFactorEnrolled: boolean;

  // Wrong passwords and wrong codes both count; reset on a successful sign-in
  @Column({ default: 0, select: false })
  failedAttempts: number;

  @Column({ type: 'timestamp', nullable: true, select: false })
  lockedUntil: Date | null;

  @Column({ type: 'timestamp', nullable: true })
  lastSignInAt: Date | null;
}

// What the API returns for a staff member (the contract's Staff schema)
export const toStaffView = (staff: Staff) => ({
  id: staff.id,
  name: staff.name,
  email: staff.email,
  role: staff.role,
  status: staff.status,
  twoFactorEnrolled: staff.twoFactorEnrolled,
  lastSignInAt: staff.lastSignInAt ?? null,
  createdAt: staff.createdAt,
});
