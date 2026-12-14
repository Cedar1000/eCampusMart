import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHmac, timingSafeEqual } from 'crypto';
import { DataSource, MoreThan, Not, Repository } from 'typeorm';

import { User } from 'src/auth/entities/user.entity';
import { NotificationType } from 'src/notification/entities/notification.entity';
import { NotificationService } from 'src/notification/notification.service';
import { PushService } from 'src/notification/push.service';
import { DiditClient, DiditOutcome } from './didit.client';
import { KycCheck } from './entities/kyc-check.entity';
import {
  KYC_DAILY_LIMIT,
  KYC_IN_FLIGHT_MS,
  KYC_MESSAGES,
  KycStatus,
  SANDBOX_TEST_NINS,
  toKycSummary,
} from './kyc.constants';
import { VerifyNinDto } from './dto/verify-nin.dto';
import { encryptNin, hashNin, ninKeyIsSet } from './nin-crypto';

const DAY_MS = 24 * 60 * 60 * 1000;
const WEBHOOK_MAX_AGE_S = 300;

const KYC_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  kycStatus: true,
  ninLastDigits: true,
  kycRequestId: true,
  kycVerifiedAt: true,
} as const;

// Didit's canonical JSON for X-Signature-V2: keys sorted, compact, Unicode
// unescaped (what JSON.stringify does), whole-valued floats written as ints
// (JSON.parse already reads 1.0 as 1)
export const canonicalJson = (value: unknown): string => {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (v !== null && typeof v === 'object') {
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((key) => [key, sort((v as Record<string, unknown>)[key])]),
      );
    }
    return v;
  };

  return JSON.stringify(sort(value));
};

const isUniqueViolation = (error: unknown) =>
  (error as { code?: string })?.code === '23505';

export interface DiditWebhookPayload {
  session_id?: string;
  status?: string;
  vendor_data?: string;
  webhook_type?: string;
}

@Injectable()
export class KycService implements OnModuleInit {
  private readonly logger = new Logger(KycService.name);

  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(KycCheck)
    private readonly checkRepo: Repository<KycCheck>,
    private readonly dataSource: DataSource,
    private readonly didit: DiditClient,
    private readonly config: ConfigService,
    private readonly notificationService: NotificationService,
    private readonly pushService: PushService,
  ) {}

  // Without the key every NIN check fails, so say so when the server starts
  onModuleInit() {
    if (!ninKeyIsSet()) {
      this.logger.error(
        'KYC_ENCRYPTION_KEY is not set (at least 32 characters): NIN checks will answer 503',
      );
    }
  }

  get isSandbox() {
    // "Sandbox" or "sandbox " in the environment still means sandbox
    return (
      (this.config.get<string>('DIDIT_MODE') ?? '').trim().toLowerCase() ===
      'sandbox'
    );
  }

  async getKyc(userId: string) {
    const row = await this.userRepo.findOne({
      where: { id: userId },
      select: KYC_SELECT,
    });

    return toKycSummary(row);
  }

  async isVerified(userId: string) {
    return (await this.getKyc(userId)).status === 'verified';
  }

  async verifyNin(userId: string, { nin, dateOfBirth }: VerifyNinDto) {
    const user = await this.userRepo.findOne({
      where: { id: userId },
      select: KYC_SELECT,
    });

    if (!user) throw new NotFoundException('User not found');

    if (user.kycStatus === 'verified') {
      throw new ConflictException(KYC_MESSAGES.alreadyVerified);
    }

    if (user.kycStatus === 'in_review') {
      throw new ConflictException(KYC_MESSAGES.inReview);
    }

    // A server set up without the key can't store or look up a NIN
    if (!ninKeyIsSet()) {
      this.logger.error('NIN check refused: KYC_ENCRYPTION_KEY is not set');
      throw new ServiceUnavailableException(KYC_MESSAGES.notConfigured);
    }

    const ninHash = hashNin(nin);

    const taken = await this.userRepo.exists({
      where: { ninHash, kycStatus: 'verified', id: Not(userId) },
    });

    if (taken) throw new ConflictException(KYC_MESSAGES.ninTaken);

    const check = await this.startCheck(userId);

    try {
      return await this.finishCheck(check.id, user, nin, dateOfBirth, ninHash);
    } catch (error) {
      // Only an answer from NIMC uses one of the user's 3 checks. Our own
      // failures (a 500) and NIMC being unreachable give it back; a NIN taken
      // by another account was still answered, so it counts
      if (!(error instanceof ConflictException)) {
        try {
          await this.checkRepo.delete({ id: check.id });
        } catch (deleteError) {
          this.logger.error(
            `Couldn't give back KYC check ${check.id}`,
            deleteError,
          );
        }
      }
      throw error;
    }
  }

  private async finishCheck(
    checkId: string,
    user: Pick<User, 'id' | 'firstName' | 'lastName'>,
    nin: string,
    dateOfBirth: string,
    ninHash: string,
  ) {
    const outcome = await this.runCheck(nin, dateOfBirth, user);

    if (outcome.kind === 'rejected-input') {
      throw new BadRequestException(KYC_MESSAGES.rejectedInput);
    }

    if (outcome.kind !== 'result') {
      throw new ServiceUnavailableException(KYC_MESSAGES.unavailable);
    }

    await this.checkRepo.update(
      { id: checkId },
      { status: outcome.status, requestId: outcome.requestId },
    );

    const verifiedAt = outcome.status === 'verified' ? new Date() : null;

    try {
      await this.userRepo.update(
        { id: user.id },
        {
          kycStatus: outcome.status,
          ninEncrypted: encryptNin(nin),
          ninHash,
          ninLastDigits: nin.slice(-3),
          kycRequestId: outcome.requestId,
          kycVerifiedAt: verifiedAt,
        },
      );
    } catch (error) {
      // Another account verified this NIN while Didit was answering
      if (!isUniqueViolation(error)) throw error;
      throw new ConflictException(KYC_MESSAGES.ninTaken);
    }

    return {
      status: 'success',
      data: {
        status: outcome.status,
        ninLastDigits: nin.slice(-3),
        verifiedAt,
      },
    };
  }

  // Sandbox only: back to unverified, with the day's checks cleared
  async reset(userId: string) {
    if (!this.isSandbox) throw new NotFoundException('Cannot DELETE /kyc/nin');

    await this.userRepo.update(
      { id: userId },
      {
        kycStatus: 'unverified',
        ninEncrypted: null,
        ninHash: null,
        ninLastDigits: null,
        kycRequestId: null,
        kycVerifiedAt: null,
      },
    );
    await this.checkRepo.delete({ userId });

    return { status: 'success', data: toKycSummary(null) };
  }

  // Didit signs each webhook with the destination's secret
  // (DIDIT_WEBHOOK_SECRET), in hex HMAC-SHA256, two ways:
  // - X-Signature-V2, over the body as canonical JSON (keys sorted, compact,
  //   Unicode unescaped, whole floats as ints). Didit recommends it: it holds
  //   even if something re-encodes the body on the way in.
  // - X-Signature, over the raw bytes.
  // Either is accepted, as are their -Previous versions while a secret is
  // rotated. X-Timestamp must be within 5 minutes
  verifyWebhook(
    rawBody: Buffer | undefined,
    headers: Record<string, string | string[] | undefined>,
    nowS = Math.floor(Date.now() / 1000),
  ) {
    const secret = this.config.get<string>('DIDIT_WEBHOOK_SECRET');

    if (!secret) {
      this.logger.error(
        'Didit webhook refused: DIDIT_WEBHOOK_SECRET is not set',
      );
      throw new UnauthorizedException('Invalid signature');
    }

    if (!rawBody) {
      this.logger.error('Didit webhook refused: no raw body to check');
      throw new UnauthorizedException('Invalid signature');
    }

    const timestamp = Number(headers['x-timestamp']);
    if (
      !Number.isFinite(timestamp) ||
      Math.abs(nowS - timestamp) > WEBHOOK_MAX_AGE_S
    ) {
      this.logger.warn(
        `Didit webhook refused: stale or missing X-Timestamp (${String(headers['x-timestamp'])}, server time ${nowS})`,
      );
      throw new UnauthorizedException('Stale webhook');
    }

    const sign = (data: string | Buffer) =>
      createHmac('sha256', secret).update(data).digest();

    const matches = (names: string[], expected: Buffer) =>
      names.some((name) => {
        const value = headers[name];
        if (typeof value !== 'string' || !/^[0-9a-f]+$/i.test(value))
          return false;
        const given = Buffer.from(value, 'hex');
        return (
          given.length === expected.length && timingSafeEqual(given, expected)
        );
      });

    let canonical: string | null = null;
    try {
      canonical = canonicalJson(JSON.parse(rawBody.toString('utf8')));
    } catch {
      canonical = null;
    }

    const valid =
      (canonical !== null &&
        matches(
          ['x-signature-v2', 'x-signature-v2-previous'],
          sign(canonical),
        )) ||
      matches(['x-signature', 'x-signature-previous'], sign(rawBody));

    if (!valid) {
      const sent = Object.keys(headers)
        .filter((name) => name.startsWith('x-signature'))
        .join(', ');
      this.logger.warn(
        `Didit webhook refused: no signature matched (headers sent: ${sent || 'none'}). Check DIDIT_WEBHOOK_SECRET is this destination's secret`,
      );
      throw new UnauthorizedException('Invalid signature');
    }
  }

  // A person settled a check that was in review. Repeats are ignored
  async settleFromWebhook(payload: DiditWebhookPayload) {
    if (payload.webhook_type !== 'status.updated' || !payload.session_id)
      return;

    const status = (payload.status ?? '').toLowerCase();

    const settled: KycStatus | null =
      status === 'approved'
        ? 'verified'
        : status === 'declined'
          ? 'declined'
          : null;

    if (!settled) return;

    const user = await this.userRepo.findOne({
      where: { kycRequestId: payload.session_id },
      select: KYC_SELECT,
    });

    if (!user || user.kycStatus !== 'in_review') return;

    if (payload.vendor_data && payload.vendor_data !== user.id) {
      this.logger.warn(
        `Didit webhook vendor_data doesn't match ${payload.session_id}`,
      );
      return;
    }

    let final: KycStatus = settled;
    try {
      await this.userRepo.update(
        { id: user.id, kycStatus: 'in_review' },
        {
          kycStatus: settled,
          kycVerifiedAt: settled === 'verified' ? new Date() : null,
        },
      );
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // The NIN was verified on another account in the meantime
      final = 'declined';
      await this.userRepo.update(
        { id: user.id, kycStatus: 'in_review' },
        { kycStatus: final },
      );
    }

    await this.checkRepo.update(
      { requestId: payload.session_id },
      { status: final },
    );
    await this.notifySettled(user.id, final);
  }

  private async notifySettled(userId: string, status: KycStatus) {
    const verified = status === 'verified';
    const title = verified ? 'Identity verified' : 'Identity check declined';
    const body = verified
      ? 'Your NIN is verified. You can now withdraw from your wallet.'
      : "We couldn't verify your NIN. Check your details and try again.";

    await this.notificationService.create({
      userId,
      type: NotificationType.KYC_UPDATED,
      title,
      body,
      data: { status },
    });

    await this.pushService.send([userId], {
      title,
      body,
      data: { type: 'kyc-updated', status },
    });
  }

  // Counts the user's checks and records this one, under a per-user lock so
  // two requests at once can't both take the last try
  private async startCheck(userId: string) {
    return await this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `kyc:${userId}`,
      ]);

      const repo = manager.getRepository(KycCheck);

      const running = await repo.exists({
        where: {
          userId,
          status: 'pending',
          createdAt: MoreThan(new Date(Date.now() - KYC_IN_FLIGHT_MS)),
        },
      });

      if (running) throw new ConflictException(KYC_MESSAGES.running);

      const used = await repo.count({
        where: { userId, createdAt: MoreThan(new Date(Date.now() - DAY_MS)) },
      });

      if (used >= KYC_DAILY_LIMIT) {
        throw new HttpException(
          KYC_MESSAGES.limit,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }

      return await repo.save(repo.create({ userId, status: 'pending' }));
    });
  }

  private async runCheck(
    nin: string,
    dateOfBirth: string,
    user: Pick<User, 'id' | 'firstName' | 'lastName'>,
  ): Promise<DiditOutcome> {
    if (this.isSandbox && nin in SANDBOX_TEST_NINS) {
      const result = SANDBOX_TEST_NINS[nin];
      if (result === 'unavailable') return { kind: 'unavailable' };
      return {
        kind: 'result',
        status: result,
        requestId: `sandbox-${result}-${Date.now()}`,
      };
    }

    return await this.didit.checkNin({
      nin,
      dateOfBirth,
      firstName: user.firstName ?? '',
      lastName: user.lastName ?? '',
      userId: user.id,
    });
  }
}
