import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsOptional,
  IsUUID,
  Matches,
  ValidateIf,
} from 'class-validator';
import {
  Brackets,
  DataSource,
  EntityManager,
  In,
  Not,
  SelectQueryBuilder,
} from 'typeorm';
import { User } from 'src/auth/entities/user.entity';
import { Message, MessageIndentity } from 'src/chat/entities/message.entity';
import { NotificationType } from 'src/notification/entities/notification.entity';
import { NotificationService } from 'src/notification/notification.service';
import { PushService } from 'src/notification/push.service';
import { Report } from 'src/report/entities/report.entity';
import {
  ACTIONS_FOR,
  REPORT_ACTIONS,
  REPORT_STATUSES,
  REPORT_TARGET_TYPES,
} from 'src/report/report-rules';
import type {
  ReportAction,
  ReportStatus,
  ReportTargetType,
} from 'src/report/report-rules';
import { Review, ReviewPartyType } from 'src/review/entities/review.entity';
import { recountRatings } from 'src/review/review.service';
import { AdminError, notFound } from '../admin-errors';
import {
  ActionReasonDto,
  AdminListQueryDto,
  listEnvelope,
  pageOf,
  parseSort,
  toBoolean,
  validationFailed,
} from '../admin-query';
import {
  AdminRefsService,
  PartyRef,
  partyRef,
  userRef,
} from '../admin-refs.service';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import { Staff, StaffRole, StaffStatus } from '../entities/staff.entity';
import { AdminListingActionsService } from '../listings/admin-listing-actions.service';
import type { ListingKind } from '../listings/admin-listing';
import { AdminUserActionsService } from '../users/admin-user-actions.service';
import { UserWarning } from '../users/user-warning.entity';

export class ListReportsDto extends AdminListQueryDto {
  // Open reports when left out
  @IsOptional()
  @IsIn(REPORT_STATUSES)
  status?: ReportStatus;

  @IsOptional()
  @IsIn(REPORT_TARGET_TYPES)
  targetType?: ReportTargetType;

  // A staff id, "me" or "unassigned"
  @IsOptional()
  @Matches(
    /^(me|unassigned|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i,
    { message: 'assigneeId must be a staff ID, me or unassigned' },
  )
  assigneeId?: string;

  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  overdue?: boolean;

  @IsOptional()
  @IsUUID()
  targetId?: string;
}

export class AssignReportDto {
  // null unassigns
  @ValidateIf((dto: AssignReportDto) => dto.assigneeId !== null)
  @IsUUID()
  assigneeId!: string | null;
}

export class ResolveReportDto extends ActionReasonDto {
  @IsIn(REPORT_ACTIONS)
  action!: ReportAction;

  // Only with suspend_user. Left out: until lifted
  @IsOptional()
  @ValidateIf((dto: ResolveReportDto) => dto.suspendUntil !== null)
  @IsDateString()
  suspendUntil?: string | null;

  @IsOptional()
  @IsBoolean()
  closeRelated?: boolean;
}

// Soonest deadline first by default, as the queue wants
const SORTS = ['dueAt', 'createdAt'] as const;

const PAST: Record<ReportStatus, string> = {
  open: 'open',
  actioned: 'actioned',
  dismissed: 'dismissed',
};

const invalidState = (message: string) =>
  new AdminError(HttpStatus.CONFLICT, 'INVALID_STATE', message);

// The person a warning lands on is told about which kind of thing
const WARNED_ABOUT: Record<
  ReportTargetType,
  'listing' | 'message' | 'review' | 'account'
> = {
  listing: 'listing',
  message: 'message',
  review: 'review',
  user: 'account',
};

export const warningNotice = (report: Pick<Report, 'targetType' | 'label'>) => {
  const about = {
    listing: `your listing "${report.label}"`,
    message: 'a message you sent',
    review: 'a review you wrote',
    user: 'your account',
  }[report.targetType];
  return {
    title: 'A warning from eCampusMart',
    body: `We received a report about ${about} and found it breaks eCampusMart's community rules. Please follow the rules: repeated problems can lead to your account being suspended.`,
  };
};

// What a reporter is told: never what was done
export const REVIEWED_NOTICE = {
  title: 'Thanks for your report',
  body: "We've reviewed your report. Thanks for helping keep eCampusMart safe.",
};

const LISTING_ACTIONS = {
  hide_listing: 'hide',
  remove_listing: 'remove',
} as const;

// The reports queue (admin issue #21): reports from the app (#18) with their
// deadlines, assigning them, deciding them, and the only way staff can read
// a user's chat: the reported message and the messages around it
@Injectable()
export class AdminReportsService {
  private readonly logger = new Logger('AdminReports');

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly refs: AdminRefsService,
    private readonly audit: AdminAuditService,
    private readonly userActions: AdminUserActionsService,
    private readonly listingActions: AdminListingActionsService,
    private readonly notifications: NotificationService,
    private readonly push: PushService,
  ) {}

  private get reports() {
    return this.dataSource.getRepository(Report);
  }

  async list(dto: ListReportsDto, actor: AuditActor) {
    const { page, limit } = pageOf(dto);
    const sort = parseSort(dto.sort ?? 'dueAt', SORTS);
    const query = this.reports
      .createQueryBuilder('report')
      .where('report.status = :status', { status: dto.status ?? 'open' });

    if (dto.targetType) {
      query.andWhere('report.targetType = :targetType', {
        targetType: dto.targetType,
      });
    }
    if (dto.targetId) {
      query.andWhere('report.targetId = :targetId', { targetId: dto.targetId });
    }
    if (dto.assigneeId === 'unassigned') {
      query.andWhere('report.assigneeId IS NULL');
    } else if (dto.assigneeId) {
      query.andWhere('report.assigneeId = :assigneeId', {
        assigneeId: dto.assigneeId === 'me' ? actor.staff.id : dto.assigneeId,
      });
    }
    if (dto.overdue !== undefined) {
      this.overdue(query, dto.overdue);
    }
    if (dto.search?.trim()) {
      // The label: the listing's title, or the user's or store's name
      query.andWhere('report.label ILIKE :search', {
        search: `%${dto.search.trim().replace(/[\\%_]/g, '\\$&')}%`,
      });
    }

    const [rows, count] = await query
      .orderBy(`report.${sort.key}`, sort.descending ? 'DESC' : 'ASC')
      .addOrderBy('report.id', sort.descending ? 'DESC' : 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return listEnvelope(await this.views(rows), count, page, limit);
  }

  async get(id: string) {
    const report = await this.reports.findOneBy({ id });
    if (!report) throw notFound('No report with that ID');
    const [data] = await this.views([report]);
    return { status: 'success', message: 'OK', data };
  }

  // To a moderator (or a super-admin), or back to nobody with null
  async assign(id: string, assigneeId: string | null, actor: AuditActor) {
    const assignee = assigneeId
      ? await this.dataSource.manager.findOne(Staff, {
          where: {
            id: assigneeId,
            status: StaffStatus.ACTIVE,
            role: In([StaffRole.MODERATOR, StaffRole.SUPER_ADMIN]),
          },
          select: ['id', 'name'],
        })
      : null;
    if (assigneeId && !assignee) {
      throw notFound('No active moderator with that ID');
    }

    await this.dataSource.transaction(async (manager) => {
      const report = await manager.findOne(Report, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!report) throw notFound('No report with that ID');
      await manager.update(
        Report,
        { id },
        {
          assigneeId: assignee?.id ?? null,
          assigneeName: assignee?.name.slice(0, 120) ?? null,
        },
      );
      await this.audit.record(
        actor,
        {
          action: 'report.assign',
          target: { type: 'report', id, label: report.label },
          before: { assigneeId: report.assigneeId },
          after: { assigneeId: assignee?.id ?? null },
        },
        manager,
      );
    });
    return this.get(id);
  }

  // Takes the action and closes the report, and with closeRelated (the
  // default) the other open reports on the same thing, in one transaction
  async resolve(id: string, dto: ResolveReportDto, actor: AuditActor) {
    if (dto.suspendUntil && dto.action !== 'suspend_user') {
      throw validationFailed('suspendUntil is only for suspend_user');
    }
    const until = dto.suspendUntil ? new Date(dto.suspendUntil) : null;
    if (until && until <= new Date()) {
      throw validationFailed('suspendUntil must be in the future');
    }

    const afterCommit: (() => Promise<void>)[] = [];
    const { auditLogId, closed, report } = await this.dataSource.transaction(
      async (manager) => {
        const report = await manager.findOne(Report, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!report) throw notFound('No report with that ID');
        if (report.status !== 'open') {
          throw new AdminError(
            HttpStatus.CONFLICT,
            'ALREADY_DECIDED',
            `This report was already ${PAST[report.status]}`,
          );
        }
        if (!ACTIONS_FOR[report.targetType].includes(dto.action)) {
          throw validationFailed(
            `${dto.action} doesn't fit a reported ${report.targetType}`,
          );
        }

        const done = await this.apply(
          manager,
          report,
          dto,
          until,
          actor,
          afterCommit,
        );

        const related =
          dto.closeRelated === false
            ? []
            : await manager.find(Report, {
                where: {
                  targetType: report.targetType,
                  targetId: report.targetId,
                  status: 'open',
                  id: Not(id),
                },
                lock: { mode: 'pessimistic_write' },
              });
        const status: ReportStatus =
          dto.action === 'dismiss' ? 'dismissed' : 'actioned';
        const closed = [report, ...related];
        await manager.update(
          Report,
          { id: In(closed.map((row) => row.id)) },
          {
            status,
            resolvedAction: dto.action,
            resolutionReason: dto.reason,
            resolvedById: actor.staff.id,
            resolvedByName: actor.staff.name.slice(0, 120),
            resolvedAt: new Date(),
          },
        );

        const auditLogId = await this.audit.record(
          actor,
          {
            action: 'report.resolve',
            target: { type: 'report', id, label: report.label },
            reason: dto.reason,
            before: { status: 'open' },
            after: {
              status,
              action: dto.action,
              ...done,
              ...(related.length
                ? { closedRelated: related.map((row) => row.id) }
                : {}),
            },
          },
          manager,
        );
        return { auditLogId, closed, report };
      },
    );

    for (const run of afterCommit) {
      try {
        await run();
      } catch (error) {
        this.logger.error(`After deciding report ${id}`, error as Error);
      }
    }
    await this.tellReporters(closed);

    const { data } = await this.get(id);
    const others = closed.length - 1;
    return {
      status: 'success',
      message:
        `Report ${dto.action === 'dismiss' ? 'dismissed' : 'actioned'}` +
        (others
          ? `, with ${others} other report${others > 1 ? 's' : ''} on it`
          : '') +
        ` (${report.label})`,
      auditLogId,
      data,
    };
  }

  // The decision itself, in the report's transaction. Returns what to add to
  // the report's audit entry; the user, listing and review changes write
  // their own entries too
  private async apply(
    manager: EntityManager,
    report: Report,
    dto: ResolveReportDto,
    until: Date | null,
    actor: AuditActor,
    afterCommit: (() => Promise<void>)[],
  ): Promise<Record<string, unknown>> {
    const person = () => {
      if (!report.againstUserId) {
        throw invalidState('The person behind this no longer has an account');
      }
      return report.againstUserId;
    };

    switch (dto.action) {
      case 'dismiss':
        return {};

      case 'warn_user': {
        const userId = person();
        const user = await manager.findOne(User, {
          where: { id: userId },
          select: ['id', 'firstName', 'lastName'],
        });
        if (!user)
          throw invalidState('The person behind this no longer has an account');
        const warning = await manager.save(
          manager.create(UserWarning, {
            userId,
            reason: dto.reason,
            reportId: report.id,
            staffId: actor.staff.id,
            staffName: actor.staff.name.slice(0, 120),
          }),
        );
        await this.audit.record(
          actor,
          {
            action: 'user.warn',
            target: {
              type: 'user',
              id: userId,
              label: [user.firstName, user.lastName].filter(Boolean).join(' '),
            },
            reason: dto.reason,
            after: { warningId: warning.id, reportId: report.id },
          },
          manager,
        );
        afterCommit.push(() => this.tellWarned(userId, report));
        return { warnedUserId: userId };
      }

      case 'suspend_user': {
        const userId = person();
        await this.userActions.suspendWith(
          manager,
          userId,
          { reason: dto.reason, until, messageToUser: null },
          actor,
        );
        afterCommit.push(() => this.userActions.endSessions(userId));
        return { suspendedUserId: userId, until };
      }

      case 'ban_user': {
        const userId = person();
        await this.userActions.banWith(manager, userId, dto.reason, actor);
        afterCommit.push(() => this.userActions.endSessions(userId));
        return { bannedUserId: userId };
      }

      case 'hide_listing':
      case 'remove_listing': {
        const action = LISTING_ACTIONS[dto.action];
        const kind = report.listingKind as ListingKind;
        const { listing } = await this.listingActions.actWith(
          manager,
          action,
          kind,
          report.targetId,
          dto.reason,
          actor,
        );
        afterCommit.push(() =>
          this.listingActions.tellSeller(action, kind, listing, dto.reason),
        );
        return { listingKind: kind, listingId: report.targetId };
      }

      case 'remove_review': {
        const review = await manager.findOne(Review, {
          where: { id: report.targetId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!review) throw invalidState('This review no longer exists');
        if (review.moderationStatus === 'removed') {
          throw invalidState('This review is already removed');
        }
        await manager.update(
          Review,
          { id: review.id },
          {
            moderationStatus: 'removed',
            moderationReason: dto.reason,
            moderatedAt: new Date(),
            moderatedById: actor.staff.id,
            moderatedByName: actor.staff.name.slice(0, 120),
          },
        );
        await recountRatings(manager, review);
        await this.audit.record(
          actor,
          {
            action: 'review.remove',
            target: { type: 'review', id: review.id, label: report.label },
            reason: dto.reason,
            before: { moderationStatus: 'visible' },
            after: { moderationStatus: 'removed' },
          },
          manager,
        );
        return { reviewId: review.id };
      }

      case 'remove_message': {
        const message = await manager.findOne(Message, {
          where: { id: report.targetId },
          select: ['id', 'isDeleted'],
          lock: { mode: 'pessimistic_write' },
        });
        if (!message) throw invalidState('This message no longer exists');
        if (message.isDeleted) {
          throw invalidState('This message is already removed');
        }
        // Kept, marked deleted: the app shows it without its text or media
        await manager.update(Message, { id: message.id }, { isDeleted: true });
        return { messageId: message.id };
      }
    }
  }

  // The reported message and up to 20 messages either side. Every read is in
  // the audit log, since it's someone's private chat
  async messages(id: string, actor: AuditActor) {
    const report = await this.reports.findOneBy({ id });
    if (!report) throw notFound('No report with that ID');
    if (report.targetType !== 'message' || !report.conversationId) {
      throw new AdminError(
        HttpStatus.FORBIDDEN,
        'CHAT_NOT_VISIBLE',
        'Only the chat around a reported message can be read',
      );
    }

    const repo = this.dataSource.getRepository(Message);
    const reported = await repo.findOneBy({ id: report.targetId });
    let messages: Message[] = [];
    if (reported) {
      const around = (direction: 'before' | 'after') =>
        repo
          .createQueryBuilder('message')
          .where('message.conversationId = :conversationId', {
            conversationId: report.conversationId,
          })
          .andWhere(
            new Brackets((q) =>
              q
                .where(
                  `message.createdAt ${direction === 'before' ? '<' : '>'} :at`,
                  { at: reported.createdAt },
                )
                .orWhere(
                  `message.createdAt = :at AND message.id ${direction === 'before' ? '<' : '>'} :reportedId`,
                  { at: reported.createdAt, reportedId: reported.id },
                ),
            ),
          )
          .orderBy('message.createdAt', direction === 'before' ? 'DESC' : 'ASC')
          .addOrderBy('message.id', direction === 'before' ? 'DESC' : 'ASC')
          .take(20)
          .getMany();
      const [before, after] = await Promise.all([
        around('before'),
        around('after'),
      ]);
      messages = [...before.reverse(), reported, ...after];
    }

    await this.audit.record(actor, {
      action: 'report.read_messages',
      target: { type: 'report', id, label: report.label },
      after: { conversationId: report.conversationId, count: messages.length },
    });

    return {
      status: 'success',
      message: 'OK',
      data: {
        reportedMessageId: report.targetId,
        messages: await this.messageViews(messages),
      },
    };
  }

  private overdue(query: SelectQueryBuilder<Report>, overdue: boolean) {
    query.andWhere(
      overdue
        ? "report.status = 'open' AND report.dueAt < now()"
        : "NOT (report.status = 'open' AND report.dueAt < now())",
    );
  }

  // The contract's Report
  private async views(rows: Report[]) {
    if (!rows.length) return [];
    const byType = (type: string) =>
      rows.filter((row) => row.ownerType === type).map((row) => row.ownerId);

    const reviews = await this.dataSource.manager.find(Review, {
      where: {
        id: In(
          rows
            .filter((row) => row.targetType === 'review')
            .map((row) => row.targetId),
        ),
      },
      select: ['id', 'receiverId', 'receiverType'],
    });
    const receivers = new Map(reviews.map((review) => [review.id, review]));
    const receiverIds = (type: ReviewPartyType) =>
      reviews.filter((r) => r.receiverType === type).map((r) => r.receiverId);

    const [reporters, owners, productStores, serviceStores, others] =
      await Promise.all([
        this.refs.users(rows.map((row) => row.reporterId)),
        this.refs.users([
          ...byType('user'),
          ...receiverIds(ReviewPartyType.USER),
        ]),
        this.refs.productStores([
          ...byType('product-store'),
          ...receiverIds(ReviewPartyType.PRODUCT_STORE),
        ]),
        this.refs.serviceStores([
          ...byType('service-store'),
          ...receiverIds(ReviewPartyType.SERVICE_STORE),
        ]),
        this.openCounts(rows),
      ]);

    const party = (type: string, id: string): PartyRef =>
      type === 'product-store'
        ? partyRef('product-store', id, productStores)
        : type === 'service-store'
          ? partyRef('service-store', id, serviceStores)
          : partyRef('user', id, new Map([[id, owners.get(id)?.name ?? '']]));

    const now = Date.now();
    return rows.map((row) => {
      const review =
        row.targetType === 'review' ? receivers.get(row.targetId) : null;
      const key = `${row.targetType}:${row.targetId}`;
      return {
        id: row.id,
        targetType: row.targetType,
        target: {
          id: row.targetId,
          label: row.label,
          listingKind: row.listingKind,
          owner: party(row.ownerType, row.ownerId),
          preview: row.preview,
          rating: row.rating,
          about: review ? party(review.receiverType, review.receiverId) : null,
        },
        category: row.category,
        details: row.details,
        reporter: userRef(row.reporterId, reporters),
        status: row.status,
        assignee: row.assigneeId
          ? { id: row.assigneeId, name: row.assigneeName ?? '' }
          : null,
        dueAt: row.dueAt,
        isOverdue: row.status === 'open' && row.dueAt.getTime() < now,
        otherOpenReportsOnTarget:
          (others.get(key) ?? 0) - (row.status === 'open' ? 1 : 0),
        resolution:
          row.resolvedAction && row.resolvedById && row.resolvedAt
            ? {
                action: row.resolvedAction,
                reason: row.resolutionReason ?? '',
                by: { id: row.resolvedById, name: row.resolvedByName ?? '' },
                at: row.resolvedAt,
              }
            : null,
        createdAt: row.createdAt,
      };
    });
  }

  // Open reports per target, keyed "targetType:targetId"
  private async openCounts(rows: Report[]) {
    const found = await this.reports
      .createQueryBuilder('report')
      .select('report.targetType', 'type')
      .addSelect('report.targetId', 'id')
      .addSelect('COUNT(*)', 'count')
      .where("report.status = 'open'")
      .andWhere('report.targetId IN (:...ids)', {
        ids: [...new Set(rows.map((row) => row.targetId))],
      })
      .groupBy('report.targetType')
      .addGroupBy('report.targetId')
      .getRawMany<{ type: string; id: string; count: string }>();
    return new Map(
      found.map((row) => [`${row.type}:${row.id}`, Number(row.count)]),
    );
  }

  // The contract's ChatMessage. A message staff removed shows without its
  // text or media, as in the app
  private async messageViews(messages: Message[]) {
    const ids = (type: MessageIndentity) =>
      messages.filter((m) => m.senderType === type).map((m) => m.senderId);
    const [users, productStores, serviceStores] = await Promise.all([
      this.refs.users(ids(MessageIndentity.USER)),
      this.refs.productStores(ids(MessageIndentity.PRODUCT_STORE)),
      this.refs.serviceStores(ids(MessageIndentity.SERVICE_STORE)),
    ]);
    return messages.map((message) => ({
      id: message.id,
      from: {
        kind: message.senderType,
        id: message.senderId,
        name:
          message.senderType === MessageIndentity.PRODUCT_STORE
            ? (productStores.get(message.senderId) ?? '')
            : message.senderType === MessageIndentity.SERVICE_STORE
              ? (serviceStores.get(message.senderId) ?? '')
              : (users.get(message.senderId)?.name ?? ''),
      },
      staff: null,
      type: message.type,
      content: message.isDeleted ? null : (message.content ?? null),
      media: message.isDeleted
        ? []
        : (message.media ?? []).map((item) => ({
            url: item.url,
            thumbnail: item.thumbnail ?? null,
          })),
      createdAt: message.createdAt,
    }));
  }

  // Saved in their notifications and pushed. Never fails the decision
  private async tellWarned(userId: string, report: Report) {
    const notice = warningNotice(report);
    const data = {
      reportId: report.id,
      about: WARNED_ABOUT[report.targetType],
    };
    await this.notifications.create({
      userId,
      type: NotificationType.ACCOUNT_WARNED,
      ...notice,
      data,
    });
    await this.push.send([userId], {
      ...notice,
      data: { type: 'account-warned', ...data },
    });
  }

  // Each reporter whose report was closed: reviewed, never what was done
  private async tellReporters(closed: Report[]) {
    for (const report of closed) {
      try {
        await this.notifications.create({
          userId: report.reporterId,
          type: NotificationType.REPORT_REVIEWED,
          ...REVIEWED_NOTICE,
          data: { reportId: report.id },
        });
        await this.push.send([report.reporterId], {
          ...REVIEWED_NOTICE,
          data: { type: 'report-reviewed', reportId: report.id },
        });
      } catch (error) {
        this.logger.error(
          `Telling the reporter of ${report.id} failed`,
          error as Error,
        );
      }
    }
  }
}
