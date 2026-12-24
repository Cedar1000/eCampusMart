import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { Brackets, DataSource, EntityManager } from 'typeorm';
import { AdminError, notFound } from '../admin-errors';
import { AdminListQueryDto, listEnvelope, pageOf } from '../admin-query';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import { Flag } from './flag.entity';
import {
  CANCELLATIONS_WINDOW_DAYS,
  FLAG_RULES,
  FLAG_STATUSES,
  HIGH_VALUE_NAIRA,
  MANY_REPORTS_REPORTERS,
  NEW_ACCOUNT_DAYS,
  REPEATED_CANCELLATIONS,
  REPORTS_WINDOW_DAYS,
  naira,
  plural,
} from './flag-rules';
import type { FlagRule, FlagStatus, FlagSubjectType } from './flag-rules';

export class ListFlagsDto extends AdminListQueryDto {
  // Open flags when left out
  @IsOptional()
  @IsIn(FLAG_STATUSES)
  status?: FlagStatus;

  @IsOptional()
  @IsIn(FLAG_RULES)
  rule?: FlagRule;

  @IsOptional()
  @IsUUID()
  subjectId?: string;
}

interface NewFlag {
  rule: FlagRule;
  subjectType: FlagSubjectType;
  subjectId: string;
  subjectKind: string | null;
  subjectUserId: string | null;
  label: string;
  details: string;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const fullName = (first: string | null, last: string | null) =>
  [first, last].filter(Boolean).join(' ').trim();

// Automatic flags (admin issue #23): raised by FlagsSweep, worked by
// moderators. A subject is flagged again by the same rule only on new
// evidence after its last flag was decided
@Injectable()
export class AdminFlagsService {
  private readonly logger = new Logger('AdminFlags');

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AdminAuditService,
  ) {}

  private get flags() {
    return this.dataSource.getRepository(Flag);
  }

  // Newest first
  async list(dto: ListFlagsDto) {
    const { page, limit } = pageOf(dto);
    const [rows, count] = await this.flags.findAndCount({
      where: {
        status: dto.status ?? 'open',
        ...(dto.rule ? { rule: dto.rule } : {}),
        ...(dto.subjectId ? { subjectId: dto.subjectId } : {}),
      },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return listEnvelope(rows.map(view), count, page, limit);
  }

  // A false alarm
  async dismiss(id: string, reason: string, actor: AuditActor) {
    const auditLogId = await this.dataSource.transaction(async (manager) => {
      const flag = await manager.findOne(Flag, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!flag) throw notFound('No flag with that ID');
      if (flag.status !== 'open') {
        throw new AdminError(
          HttpStatus.CONFLICT,
          'ALREADY_DECIDED',
          `This flag was already ${flag.status}`,
        );
      }
      await manager.update(
        Flag,
        { id },
        {
          status: 'dismissed',
          decidedAt: new Date(),
          decidedById: actor.staff.id,
          decidedByName: actor.staff.name.slice(0, 120),
          decision: reason,
        },
      );
      return this.audit.record(
        actor,
        {
          action: 'flag.dismiss',
          target: { type: 'flag', id, label: flag.label },
          reason,
          before: { status: 'open', rule: flag.rule },
          after: { status: 'dismissed' },
        },
        manager,
      );
    });
    const flag = await this.flags.findOneByOrFail({ id });
    return {
      status: 'success',
      message: 'Flag dismissed',
      auditLogId,
      data: view(flag),
    };
  }

  // When staff act on a subject (in that action's transaction): its open
  // flags are marked actioned. "how" is the action, e.g. user.suspend
  async markActioned(
    manager: EntityManager,
    subjects: { type: FlagSubjectType; id: string }[],
    actor: AuditActor,
    how: string,
  ) {
    for (const subject of subjects) {
      await manager.update(
        Flag,
        { subjectType: subject.type, subjectId: subject.id, status: 'open' },
        {
          status: 'actioned',
          decidedAt: new Date(),
          decidedById: actor.staff.id,
          decidedByName: actor.staff.name.slice(0, 120),
          decision: how,
        },
      );
    }
  }

  // Every open flag on the person, their stores and their listings: when
  // they're warned, suspended or banned
  async markActionedForUser(
    manager: EntityManager,
    userId: string,
    actor: AuditActor,
    how: string,
  ) {
    await manager.update(
      Flag,
      { subjectUserId: userId, status: 'open' },
      {
        status: 'actioned',
        decidedAt: new Date(),
        decidedById: actor.staff.id,
        decidedByName: actor.staff.name.slice(0, 120),
        decision: how,
      },
    );
  }

  // UserDetail.openFlags: on the person, their stores and their listings
  async openFor(userId: string) {
    const rows = await this.flags.find({
      where: { subjectUserId: userId, status: 'open' },
      order: { createdAt: 'DESC' },
    });
    return rows.map(view);
  }

  // The dashboard's openFlags, optionally for one campus (the person's)
  countOpen(campusId?: string) {
    const query = this.flags
      .createQueryBuilder('flag')
      .where("flag.status = 'open'");
    if (campusId) {
      query.andWhere(
        new Brackets((q) =>
          q.where(
            `CAST(flag.subjectUserId AS text) IN (SELECT CAST("id" AS text) FROM "user" WHERE "campusId" = :flagCampus)`,
            { flagCampus: campusId },
          ),
        ),
      );
    }
    return query.getCount();
  }

  // Runs every rule and saves the new flags. Returns how many were raised
  async scan(now = new Date()) {
    const found = [
      ...(await this.newAccountHighValue(now)),
      ...(await this.manyReports(now)),
      ...(await this.repeatedCancellations(now)),
    ];
    let raised = 0;
    for (const flag of found) {
      // The partial unique index keeps one open flag per rule and subject,
      // even if two scans overlap
      const result = await this.flags
        .createQueryBuilder()
        .insert()
        .into(Flag)
        .values(flag)
        .orIgnore()
        .execute();
      raised += result.identifiers.filter(Boolean).length;
    }
    return raised;
  }

  // Each product is checked once
  private async newAccountHighValue(now: Date): Promise<NewFlag[]> {
    const rows = await this.dataSource.query<
      {
        id: string;
        name: string;
        price: string;
        userId: string;
        days: string;
      }[]
    >(
      `SELECT p."id", p."name", p."price", p."userId",
              FLOOR(EXTRACT(EPOCH FROM (p."createdAt" - u."createdAt")) / 86400) AS "days"
         FROM "product" p
         JOIN "user" u ON CAST(u."id" AS text) = p."userId"
        WHERE p."price" >= $1
          AND p."createdAt" >= $2
          AND p."createdAt" - u."createdAt" < make_interval(days => $3)
          AND NOT EXISTS (
            SELECT 1 FROM "flag" f
             WHERE f."rule" = 'new_account_high_value_listing'
               AND f."subjectType" = 'listing'
               AND f."subjectId" = p."id")`,
      [
        HIGH_VALUE_NAIRA,
        // Only products new enough to have been listed by a new account
        new Date(now.getTime() - (NEW_ACCOUNT_DAYS + 1) * DAY_MS),
        NEW_ACCOUNT_DAYS,
      ],
    );
    return rows.map((row) => {
      const days = Math.max(0, Number(row.days));
      return {
        rule: 'new_account_high_value_listing',
        subjectType: 'listing',
        subjectId: row.id,
        subjectKind: 'product',
        subjectUserId: row.userId,
        label: row.name,
        details: `Account ${days === 0 ? 'less than a day' : plural(days, 'day')} old listed "${row.name}" for ${naira(Number(row.price))}.`,
      };
    });
  }

  // Reports since the window began, or since this person's last flag for
  // this rule was decided, whichever is later
  private async manyReports(now: Date): Promise<NewFlag[]> {
    const rows = await this.dataSource.query<
      {
        id: string;
        firstName: string | null;
        lastName: string | null;
        reporters: string;
        reports: string;
      }[]
    >(
      `SELECT r."againstUserId" AS "id", u."firstName", u."lastName",
              COUNT(DISTINCT r."reporterId") AS "reporters", COUNT(*) AS "reports"
         FROM "report" r
         JOIN "user" u ON u."id" = r."againstUserId"
        WHERE r."againstUserId" IS NOT NULL
          AND r."createdAt" >= $1
          AND r."createdAt" > COALESCE((
            SELECT MAX(f."decidedAt") FROM "flag" f
             WHERE f."rule" = 'many_reports' AND f."subjectType" = 'user'
               AND f."subjectId" = r."againstUserId"), '-infinity')
          AND NOT EXISTS (
            SELECT 1 FROM "flag" f
             WHERE f."rule" = 'many_reports' AND f."subjectType" = 'user'
               AND f."subjectId" = r."againstUserId" AND f."status" = 'open')
        GROUP BY r."againstUserId", u."firstName", u."lastName"
       HAVING COUNT(DISTINCT r."reporterId") >= $2`,
      [
        new Date(now.getTime() - REPORTS_WINDOW_DAYS * DAY_MS),
        MANY_REPORTS_REPORTERS,
      ],
    );
    return rows.map((row) => ({
      rule: 'many_reports',
      subjectType: 'user',
      subjectId: row.id,
      subjectKind: null,
      subjectUserId: row.id,
      label: fullName(row.firstName, row.lastName),
      details: `${plural(Number(row.reports), 'report')} from ${Number(row.reporters)} different people in the last ${REPORTS_WINDOW_DAYS} days.`,
    }));
  }

  // Orders the seller cancelled (as themselves or a store) since the window
  // began, or since their last flag for this rule was decided
  private async repeatedCancellations(now: Date): Promise<NewFlag[]> {
    const rows = await this.dataSource.query<
      {
        id: string;
        firstName: string | null;
        lastName: string | null;
        cancelled: string;
      }[]
    >(
      `SELECT o."sellerId" AS "id", u."firstName", u."lastName", COUNT(*) AS "cancelled"
         FROM "order" o
         JOIN "user" u ON CAST(u."id" AS text) = o."sellerId"
        WHERE o."cancelledByRole" = 'seller'
          AND o."cancelledAt" >= $1
          AND o."cancelledAt" > COALESCE((
            SELECT MAX(f."decidedAt") FROM "flag" f
             WHERE f."rule" = 'repeated_cancellations' AND f."subjectType" = 'user'
               AND CAST(f."subjectId" AS text) = o."sellerId"), '-infinity')
          AND NOT EXISTS (
            SELECT 1 FROM "flag" f
             WHERE f."rule" = 'repeated_cancellations' AND f."subjectType" = 'user'
               AND CAST(f."subjectId" AS text) = o."sellerId" AND f."status" = 'open')
        GROUP BY o."sellerId", u."firstName", u."lastName"
       HAVING COUNT(*) >= $2`,
      [
        new Date(now.getTime() - CANCELLATIONS_WINDOW_DAYS * DAY_MS),
        REPEATED_CANCELLATIONS,
      ],
    );
    return rows.map((row) => ({
      rule: 'repeated_cancellations',
      subjectType: 'user',
      subjectId: row.id,
      subjectKind: null,
      subjectUserId: row.id,
      label: fullName(row.firstName, row.lastName),
      details: `Cancelled ${plural(Number(row.cancelled), 'order')} as the seller in the last ${CANCELLATIONS_WINDOW_DAYS} days.`,
    }));
  }

  // Logs instead of throwing: a failed scan is retried on the next run
  async sweep() {
    try {
      const raised = await this.scan();
      if (raised) this.logger.log(`Raised ${plural(raised, 'flag')}`);
    } catch (error) {
      this.logger.error('Flag scan failed', error as Error);
    }
  }
}

// The contract's Flag
export const view = (flag: Flag) => ({
  id: flag.id,
  rule: flag.rule,
  subjectType: flag.subjectType,
  subject: {
    id: flag.subjectId,
    label: flag.label,
    storeKind: flag.subjectType === 'store' ? flag.subjectKind : null,
    listingKind: flag.subjectType === 'listing' ? flag.subjectKind : null,
  },
  details: flag.details,
  status: flag.status,
  createdAt: flag.createdAt,
});
