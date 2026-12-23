import {
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcryptjs';
import { IsNull, Repository } from 'typeorm';
import { AdminError } from '../admin-errors';
import { StaffSession } from '../entities/staff-session.entity';
import { Staff, StaffStatus, toStaffView } from '../entities/staff.entity';
import {
  ChallengeStep,
  SESSION_MS,
  signAccessToken,
  signChallenge,
  verifyChallenge,
} from './staff-tokens';
import {
  decryptTotpSecret,
  encryptTotpSecret,
  generateTotpSecret,
  matchTotp,
  otpauthUri,
  TotpKeyError,
} from './totp';
import { hashInviteToken } from '../staff/staff-invite';

// Wrong passwords and wrong codes together: after this many, the account waits
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

// Compared against when the email is unknown, so a wrong email takes as long as
// a wrong password and doesn't reveal which staff emails exist
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 12);

const SECRET_COLUMNS = [
  'passwordHash',
  'inviteTokenHash',
  'inviteExpiresAt',
  'totpSecret',
  'pendingTotpSecret',
  'lastTotpStep',
  'failedAttempts',
  'lockedUntil',
] as const;

const invalidCredentials = () =>
  new AdminError(
    HttpStatus.UNAUTHORIZED,
    'INVALID_CREDENTIALS',
    'Incorrect email or password',
  );

const invalidCode = (message = 'That code is wrong or has expired') =>
  new AdminError(HttpStatus.UNAUTHORIZED, 'TWO_FACTOR_INVALID', message);

const disabled = () =>
  new AdminError(
    HttpStatus.FORBIDDEN,
    'STAFF_DISABLED',
    'This staff account has been disabled',
  );

// A key problem is the server's setup, so it's a 500, but one that says so:
// the log names the problem, and staff are told to contact the backend team
const keyFailure = (logger: Logger, staffId: string, error: unknown) => {
  if (!(error instanceof TotpKeyError)) return error;
  logger.error(`Two-factor failed for staff ${staffId}: ${error.message}`);
  return new InternalServerErrorException(
    "Two-factor sign-in isn't set up correctly on the server. Tell the backend team",
  );
};

export interface SessionContext {
  ip?: string | null;
  userAgent?: string | null;
}

@Injectable()
export class AdminAuthService {
  private readonly logger = new Logger('AdminAuth');

  constructor(
    @InjectRepository(Staff) private readonly staffRepo: Repository<Staff>,
    @InjectRepository(StaffSession)
    private readonly sessionRepo: Repository<StaffSession>,
  ) {}

  // Step 1: the password. Never returns an access token, only the next step
  async signIn(email: string, password: string) {
    const staff = await this.findWithSecrets({ email });

    if (!staff) {
      await bcrypt.compare(password, DUMMY_HASH);
      throw invalidCredentials();
    }

    await this.assertNotLocked(staff);

    // An invited staff member who hasn't set a password yet can't sign in
    const matches = await bcrypt.compare(
      password,
      staff.passwordHash ?? DUMMY_HASH,
    );
    if (!staff.passwordHash || !matches) {
      await this.recordFailure(staff.id);
      throw invalidCredentials();
    }

    // Only said after the right password, so it doesn't reveal the account
    if (staff.status === StaffStatus.DISABLED) throw disabled();

    return signChallenge(
      staff.id,
      staff.twoFactorEnrolled ? 'verify_totp' : 'enrol_totp',
    );
  }

  // The invite email's link: sets the first password, once. Two-factor is
  // set up at the first sign-in after this
  async setPassword(token: string, password: string) {
    const passwordHash = await bcrypt.hash(password, 12);

    // One statement, so the same link can't be used twice at once
    const result = await this.staffRepo
      .createQueryBuilder()
      .update(Staff)
      .set({ passwordHash, inviteTokenHash: null, inviteExpiresAt: null })
      .where('"inviteTokenHash" = :tokenHash', {
        tokenHash: hashInviteToken(token),
      })
      .andWhere('"inviteExpiresAt" > :now', { now: new Date() })
      .andWhere('status = :status', { status: StaffStatus.INVITED })
      .execute();

    // 409, like every INVALID_STATE in the contract (setStaffPassword)
    if (!result.affected) {
      throw new AdminError(
        HttpStatus.CONFLICT,
        'INVALID_STATE',
        'This invite link has expired or was already used',
      );
    }
  }

  // First sign-in, or after a reset: a new secret to scan. It only replaces the
  // old one once a code from it is accepted by verify()
  async enrol(challengeToken: string) {
    const { staff } = await this.staffFromChallenge(
      challengeToken,
      'enrol_totp',
    );

    if (staff.twoFactorEnrolled) {
      throw new AdminError(
        HttpStatus.CONFLICT,
        'ALREADY_ENROLLED',
        'Two-factor is already set up for this account',
      );
    }

    const secret = generateTotpSecret();
    let pendingTotpSecret: string;
    try {
      pendingTotpSecret = encryptTotpSecret(secret);
    } catch (error) {
      throw keyFailure(this.logger, staff.id, error);
    }
    await this.staffRepo.update(staff.id, { pendingTotpSecret });

    return { otpauthUri: otpauthUri(staff.email, secret), secret };
  }

  // Step 2: the six-digit code. Finishes enrolment too, then starts a session
  async verify(challengeToken: string, code: string, context: SessionContext) {
    const { staff, step: challengeStep } =
      await this.staffFromChallenge(challengeToken);
    const enrolling = challengeStep === 'enrol_totp';

    if (enrolling && staff.twoFactorEnrolled) {
      throw new AdminError(
        HttpStatus.CONFLICT,
        'ALREADY_ENROLLED',
        'Two-factor is already set up for this account',
      );
    }

    const stored = enrolling ? staff.pendingTotpSecret : staff.totpSecret;

    if (!stored || (!enrolling && !staff.twoFactorEnrolled)) {
      throw invalidCode(
        enrolling
          ? 'Scan the QR code first (POST /admin/auth/2fa/enrol)'
          : 'Two-factor is not set up for this account; sign in again',
      );
    }

    const lastStep =
      staff.lastTotpStep === null ? null : Number(staff.lastTotpStep);
    let plainSecret: string;
    try {
      plainSecret = decryptTotpSecret(stored);
    } catch (error) {
      throw keyFailure(this.logger, staff.id, error);
    }
    const step = matchTotp(plainSecret, code, lastStep);

    if (step === null) {
      await this.recordFailure(staff.id);
      throw invalidCode();
    }

    // Only one request can use a step: a code replayed at the same moment fails
    const claimed = await this.staffRepo
      .createQueryBuilder()
      .update(Staff)
      .set({
        lastTotpStep: String(step),
        failedAttempts: 0,
        lockedUntil: null,
        lastSignInAt: new Date(),
        ...(enrolling && {
          totpSecret: stored,
          pendingTotpSecret: null,
          twoFactorEnrolled: true,
          status: StaffStatus.ACTIVE,
        }),
      })
      .where('id = :id', { id: staff.id })
      .andWhere('("lastTotpStep" IS NULL OR "lastTotpStep" < :step)', { step })
      .execute();

    if (!claimed.affected) throw invalidCode();

    const expiresAt = new Date(Date.now() + SESSION_MS);
    const session = await this.sessionRepo.save(
      this.sessionRepo.create({
        staffId: staff.id,
        expiresAt,
        ip: context.ip?.slice(0, 100) ?? null,
        userAgent: context.userAgent?.slice(0, 500) ?? null,
      }),
    );

    const signedIn = await this.staffRepo.findOneByOrFail({ id: staff.id });

    return {
      accessToken: signAccessToken(staff.id, session.id, expiresAt),
      expiresAt,
      staff: toStaffView(signedIn),
    };
  }

  // Ends this session only; other browsers stay signed in
  async signOut(sessionId: string) {
    await this.sessionRepo.update(
      { id: sessionId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
  }

  // `only`: the step the challenge must be for, if it matters
  private async staffFromChallenge(token: string, only?: ChallengeStep) {
    const challenge = verifyChallenge(token);

    if (!challenge || (only && challenge.step !== only)) {
      throw invalidCode('Sign in again to get a new challenge');
    }

    const staff = await this.findWithSecrets({ id: challenge.staffId });
    if (!staff) throw invalidCode('Sign in again to get a new challenge');

    await this.assertNotLocked(staff);
    if (staff.status === StaffStatus.DISABLED) throw disabled();

    return { staff, step: challenge.step };
  }

  private findWithSecrets(where: { id: string } | { email: string }) {
    const query = this.staffRepo.createQueryBuilder('staff');

    for (const column of SECRET_COLUMNS) {
      query.addSelect(`staff.${column}`);
    }

    return 'id' in where
      ? query.where('staff.id = :id', where).getOne()
      : query.where('staff.email = :email', where).getOne();
  }

  private async assertNotLocked(staff: Staff) {
    if (!staff.lockedUntil) return;

    if (staff.lockedUntil.getTime() > Date.now()) {
      throw new AdminError(
        HttpStatus.TOO_MANY_REQUESTS,
        'RATE_LIMITED',
        `Too many wrong attempts. Try again after ${LOCK_MINUTES} minutes`,
      );
    }

    // The wait is over: start counting again
    await this.staffRepo.update(staff.id, {
      failedAttempts: 0,
      lockedUntil: null,
    });
    staff.failedAttempts = 0;
    staff.lockedUntil = null;
  }

  // One statement, so attempts made at the same time are all counted
  private async recordFailure(staffId: string) {
    await this.staffRepo
      .createQueryBuilder()
      .update(Staff)
      .set({
        failedAttempts: () => '"failedAttempts" + 1',
        lockedUntil: () =>
          `CASE WHEN "failedAttempts" + 1 >= ${MAX_FAILED_ATTEMPTS} THEN :lockUntil ELSE "lockedUntil" END`,
      })
      .where('id = :id', { id: staffId })
      // The app's clock, like every other timestamp column here
      .setParameter('lockUntil', new Date(Date.now() + LOCK_MINUTES * 60_000))
      .execute();
  }
}
