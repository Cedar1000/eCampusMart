import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { In, Repository } from 'typeorm';
import { User } from 'src/auth/entities/user.entity';
import { KycCheck } from 'src/kyc/entities/kyc-check.entity';
import { notFound } from '../admin-errors';
import { AdminListQueryDto, listEnvelope, pageOf } from '../admin-query';
import { AdminRefsService } from '../admin-refs.service';
import {
  KYC_STATUSES,
  toUserSummary,
  USER_SUMMARY_FIELDS,
} from '../users/admin-users.service';

type KycStatus = (typeof KYC_STATUSES)[number];

export class ListKycChecksDto extends AdminListQueryDto {
  @IsOptional()
  @IsUUID()
  campusId?: string;

  @IsOptional()
  @IsIn(KYC_STATUSES)
  status?: KycStatus;
}

// What a check needs from the user row: the summary, plus the NIN check
// columns. Only the NIN's last digits, never the NIN or its hash
const KYC_FIELDS = [
  ...USER_SUMMARY_FIELDS.split(','),
  'kycStatus',
  'ninLastDigits',
  'kycRequestId',
  'kycVerifiedAt',
];

// NIN checks (contract tag Identity). A user's check is their kycStatus and
// the Didit requests in kyc_check; submittedAt is their latest request
@Injectable()
export class AdminKycService {
  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(KycCheck)
    private readonly checkRepo: Repository<KycCheck>,
    private readonly refs: AdminRefsService,
  ) {}

  // Oldest submission first, so the longest wait is at the top. `status`
  // defaults to in_review
  async list(dto: ListKycChecksDto) {
    const { page, limit } = pageOf(dto);
    const status = dto.status ?? 'in_review';
    const users = this.userRepo.metadata.tableName;
    const checks = this.checkRepo.metadata.tableName;

    const params: unknown[] = [status];
    let where = `u."kycStatus" = $1`;
    if (dto.campusId) {
      params.push(dto.campusId);
      where += ` AND u."campusId" = $2`;
    }

    const [{ count }] = await this.rows<{ count: number }>(
      `SELECT COUNT(*)::int AS count FROM "${users}" u WHERE ${where}`,
      params,
    );

    const ids = (
      await this.rows<{ id: string }>(
        `SELECT u.id FROM "${users}" u
         WHERE ${where}
         ORDER BY (SELECT MAX(c."createdAt") FROM "${checks}" c
                   WHERE c."userId" = CAST(u.id AS varchar)) ASC NULLS LAST,
                  u."createdAt" ASC, u.id
         LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
        params,
      )
    ).map((row) => row.id);

    const views = await this.views(ids);
    return listEnvelope(
      ids.map((id) => views.get(id)!).filter(Boolean),
      count,
      page,
      limit,
    );
  }

  // Raw SQL rows, typed by the caller
  private async rows<T>(sql: string, params: unknown[]): Promise<T[]> {
    const result: unknown = await this.userRepo.query(sql, params);
    return result as T[];
  }

  async get(userId: string) {
    const view = (await this.views([userId])).get(userId);
    if (!view) throw notFound('No user with that ID');
    return { status: 'success', message: 'OK', data: view };
  }

  private async views(ids: string[]) {
    const result = new Map<string, ReturnType<typeof toKycView>>();
    if (!ids.length) return result;

    const [users, checks] = await Promise.all([
      this.userRepo.find({
        where: { id: In(ids) },
        select: KYC_FIELDS as (keyof User)[],
      }),
      this.checkRepo.find({
        where: { userId: In(ids) },
        order: { createdAt: 'DESC' },
      }),
    ]);
    const campuses = await this.refs.campuses(users.map((u) => u.campusId));

    for (const user of users) {
      const own = checks.filter((check) => check.userId === user.id);
      result.set(user.id, toKycView(user, own, campuses));
    }
    return result;
  }
}

// The contract's KycCheck. `checks` are the user's Didit requests, newest first
export const toKycView = (
  user: User,
  checks: KycCheck[],
  campuses: Parameters<typeof toUserSummary>[1],
) => {
  const status = user.kycStatus ?? 'unverified';
  const decided = checks.find((check) => check.status !== 'pending');
  return {
    user: toUserSummary(user, campuses),
    status,
    ninLastDigits: user.ninLastDigits ?? null,
    requestId: user.kycRequestId ?? null,
    submittedAt: checks[0]?.createdAt ?? null,
    decidedAt:
      status === 'verified'
        ? (user.kycVerifiedAt ?? decided?.updatedAt ?? null)
        : status === 'declined'
          ? (decided?.updatedAt ?? null)
          : null,
    // Didit's decline reason isn't stored yet
    declineReason: null,
    // Didit's console link for a check isn't known yet
    diditUrl: null,
  };
};
