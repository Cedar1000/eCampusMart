import { Index, Entity, Column } from 'typeorm';

import { Exclude } from 'class-transformer';
import { BaseEntity } from 'src/common/base.entity';

export enum UserRole {
  USER = 'user',
  ADMIN = 'admin',
  SUPER_ADMIN = 'super-admin',
  // The official Support account users chat with. It can't sign in: staff
  // reply as it from the admin back office (src/support)
  SUPPORT = 'support',
}

// One NIN can be verified on one account only
@Index('UQ_user_verified_nin', ['ninHash'], {
  unique: true,
  where: `"kycStatus" = 'verified'`,
})
@Entity()
export class User extends BaseEntity {
  @Column()
  firstName?: string;

  @Column()
  lastName?: string;

  @Column()
  @Index({ unique: true })
  email: string;

  @Column({ nullable: true })
  phoneNumber?: string;

  @Column({ nullable: true })
  countryCode?: string;

  @Column({ nullable: true })
  campusId: string;

  @Column({ nullable: true })
  photo?: string;

  @Column({ nullable: true })
  bio?: string;

  @Column({ nullable: true })
  photoKey?: string;

  @Column({ default: 0 })
  unreadMessages: number;

  // Null for accounts that only sign in with Google, until they set one
  @Column({ select: false, nullable: true, type: 'varchar' })
  @Exclude({ toPlainOnly: true })
  password: string | null;

  // Clerk user id ("user_…") of the Google sign-in linked to this account
  @Column({ nullable: true, type: 'varchar' })
  @Index({ unique: true })
  clerkId?: string | null;

  @Column({ default: false })
  isVerified?: boolean;

  @Column({ default: true })
  isActive?: boolean;

  // Set by staff (admin issue #13): 'suspended' or 'banned' blocks sign-in and
  // every request with 403 ACCOUNT_SUSPENDED or ACCOUNT_BANNED. The details are
  // in user_suspension
  @Column({ type: 'varchar', default: 'active' })
  accountStatus?: 'active' | 'suspended' | 'banned';

  @Column({ default: false })
  emailVerified?: boolean;

  @Column({ type: 'int', nullable: true, select: false })
  otp?: number | null;

  @Column({ type: 'int', nullable: true, select: false })
  pinOtp?: number | null;

  @Column({ nullable: true, select: false, type: 'timestamptz' })
  pinOtpExpiration?: Date | null;

  @Column({ default: 0, select: false })
  pinOtpAttempts?: number;

  @Column({ nullable: true, select: false, type: 'varchar', length: 64 })
  resetPinToken?: string | null;

  @Column({ nullable: true, select: false, type: 'timestamptz' })
  resetPinTokenExpires?: Date | null;

  @Column({ default: 0 })
  ratingsCount?: number;

  @Column({ nullable: true, type: 'float', default: 0 })
  ratingsAverage?: number;

  @Column({ nullable: true })
  lastLoggedIn?: Date;

  @Column({ default: false })
  isOnline?: boolean;

  @Column({ nullable: true, select: false })
  passwordChangedAt?: Date;

  // KYC: the NIN check with Didit (see src/kyc). Never loaded with the user:
  // /auth/me and login build `kyc` from these on purpose
  @Column({ type: 'varchar', default: 'unverified', select: false })
  kycStatus?: 'unverified' | 'verified' | 'in_review' | 'declined';

  // AES-256-GCM, see src/kyc/nin-crypto.ts
  @Column({ type: 'text', nullable: true, select: false })
  ninEncrypted?: string | null;

  // HMAC of the NIN, to find another account with it without decrypting
  @Column({ type: 'varchar', nullable: true, select: false })
  ninHash?: string | null;

  @Column({ type: 'varchar', length: 3, nullable: true, select: false })
  ninLastDigits?: string | null;

  // Didit's request_id, which its webhooks call session_id
  @Column({ type: 'varchar', nullable: true, select: false })
  kycRequestId?: string | null;

  @Column({ type: 'timestamptz', nullable: true, select: false })
  kycVerifiedAt?: Date | null;

  // Every token the user is given carries this. Logging out increases it, so all
  // their earlier tokens, on every device, stop working
  @Column({ type: 'int', default: 0, select: false })
  tokenVersion?: number;

  @Column({
    nullable: true,
    select: false,
    type: 'timestamptz',
  })
  passwordResetTokenExpires?: Date | null;

  @Column({ nullable: true, select: false, type: 'varchar', length: 255 })
  passwordResetToken?: string | null;

  @Column({ nullable: true, select: false, type: 'timestamptz' })
  otpExpiration?: Date | null;

  @Column({ default: 0, select: false })
  otpAttempts?: number;

  // Email change waiting for confirmation; its OTP is kept apart from the signup/reset one
  @Column({ nullable: true, select: false, type: 'varchar' })
  pendingEmail?: string | null;

  @Column({ nullable: true, select: false, type: 'varchar' })
  emailChangeOtpHash?: string | null;

  @Column({ nullable: true, select: false, type: 'timestamptz' })
  emailChangeOtpExpiration?: Date | null;

  @Column({ default: 0, select: false })
  emailChangeAttempts?: number;

  @Column({ nullable: true, select: false, type: 'varchar' })
  transactionPinHash?: string | null;

  @Column({ default: 0, select: false })
  transactionPinAttempts?: number;

  @Column({ nullable: true, select: false, type: 'timestamptz' })
  transactionPinLockedUntil?: Date | null;

  @Column({ nullable: true, select: false, type: 'varchar' })
  pendingPhoneNumber?: string | null;

  @Column({ nullable: true, select: false, type: 'varchar' })
  pendingCountryCode?: string | null;

  @Column({ nullable: true, select: false, type: 'varchar' })
  phoneOtpHash?: string | null;

  @Column({ nullable: true, select: false, type: 'timestamptz' })
  phoneOtpExpiration?: Date | null;

  @Column({ nullable: true, select: false, type: 'timestamptz' })
  phoneOtpSentAt?: Date | null;

  @Column({ default: 0, select: false })
  phoneOtpAttempts?: number;

  @Column({ nullable: true, type: 'varchar' })
  paystackCustomerCode?: string | null;

  @Column({ nullable: true, type: 'varchar' })
  bvnVerificationStatus?: 'pending' | 'verified' | 'failed' | null;

  @Column({ nullable: true, type: 'varchar' })
  bvnVerificationMessage?: string | null;

  @Column({ type: 'enum', enum: UserRole, default: UserRole.USER })
  role?: UserRole;

  // select: false doesn't help once a field is loaded or set in memory (e.g. after save),
  // so strip them here: res.json and socket emits both serialize through toJSON
  toJSON() {
    const user: Partial<User> = { ...this };

    for (const field of USER_SECRET_FIELDS) delete user[field];

    return user;
  }
}

export const USER_SECRET_FIELDS = [
  'password',
  'otp',
  'otpExpiration',
  'otpAttempts',
  'pinOtp',
  'pinOtpExpiration',
  'pinOtpAttempts',
  'resetPinToken',
  'resetPinTokenExpires',
  'passwordChangedAt',
  'tokenVersion',
  'kycStatus',
  'ninEncrypted',
  'ninHash',
  'ninLastDigits',
  'kycRequestId',
  'kycVerifiedAt',
  'passwordResetToken',
  'passwordResetTokenExpires',
  'emailChangeOtpHash',
  'emailChangeOtpExpiration',
  'emailChangeAttempts',
  'transactionPinHash',
  'transactionPinAttempts',
  'transactionPinLockedUntil',
  'pendingPhoneNumber',
  'pendingCountryCode',
  'phoneOtpHash',
  'phoneOtpExpiration',
  'phoneOtpSentAt',
  'phoneOtpAttempts',
  'paystackCustomerCode',
] as const satisfies readonly (keyof User)[];

// What anyone may see of another user: no contact details, login data or role
export const USER_PUBLIC_FIELDS = [
  'id',
  'firstName',
  'lastName',
  'photo',
  'campusId',
  'bio',
  'ratingsAverage',
  'ratingsCount',
  'isOnline',
  'createdAt',
] as const satisfies readonly (keyof User)[];

export type PublicUser = Pick<User, (typeof USER_PUBLIC_FIELDS)[number]>;

export const toPublicUser = (user: User): PublicUser => {
  const shown: Partial<PublicUser> = {};

  for (const field of USER_PUBLIC_FIELDS) {
    (shown as Record<string, unknown>)[field] = user[field];
  }

  return shown as PublicUser;
};
