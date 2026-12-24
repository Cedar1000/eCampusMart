import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { DataSource, In, LessThan, LessThanOrEqual } from 'typeorm';
import { User } from 'src/auth/entities/user.entity';
import { Campus } from 'src/campus/entities/campus.entity';
import { NotificationType } from 'src/notification/entities/notification.entity';
import { NotificationService } from 'src/notification/notification.service';
import { PushService } from 'src/notification/push.service';
import { AdminError, notFound } from '../admin-errors';
import {
  ActionReasonDto,
  AdminListQueryDto,
  listEnvelope,
  pageOf,
  validationFailed,
} from '../admin-query';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import { BROADCAST_STATUSES, Broadcast } from './broadcast.entity';
import type {
  BroadcastAudienceType,
  BroadcastStatus,
} from './broadcast.entity';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class BroadcastAudienceDto {
  @IsIn(['everyone', 'campuses'])
  type!: BroadcastAudienceType;

  // Required for campuses
  @ValidateIf((dto: BroadcastAudienceDto) => dto.type === 'campuses')
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  campusIds?: string[];
}

export class CreateBroadcastDto extends ActionReasonDto {
  @Transform(trim)
  @IsString()
  @Length(1, 65)
  title!: string;

  @Transform(trim)
  @IsString()
  @Length(1, 240)
  body!: string;

  @ValidateNested()
  @Type(() => BroadcastAudienceDto)
  audience!: BroadcastAudienceDto;

  // Left out or null: send now
  @IsOptional()
  @ValidateIf((dto: CreateBroadcastDto) => dto.scheduledFor !== null)
  @IsDateString()
  scheduledFor?: string | null;
}

export class ListBroadcastsDto extends AdminListQueryDto {
  @IsOptional()
  @IsIn(BROADCAST_STATUSES)
  status?: BroadcastStatus;
}

// How far ahead a broadcast can be scheduled
const MAX_AHEAD_MS = 30 * 24 * 60 * 60 * 1000;
// A broadcast still "sending" after this was cut off (the server stopped)
const STUCK_MS = 30 * 60 * 1000;
// Users looked up, saved to Notifications and pushed this many at a time
const BATCH = 500;

// Push broadcasts (admin issue #25), super-admin only. Each is sent by the
// one-minute sweep when due, or straight away for "send now". A broadcast is
// claimed by moving it from scheduled to sending in one update, so it's never
// sent twice
@Injectable()
export class AdminBroadcastsService {
  private readonly logger = new Logger('AdminBroadcasts');

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AdminAuditService,
    private readonly notifications: NotificationService,
    private readonly push: PushService,
  ) {}

  private get broadcasts() {
    return this.dataSource.getRepository(Broadcast);
  }

  // Newest first
  async list(dto: ListBroadcastsDto) {
    const { page, limit } = pageOf(dto);
    const [rows, count] = await this.broadcasts.findAndCount({
      where: dto.status ? { status: dto.status } : {},
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return listEnvelope(rows.map(view), count, page, limit);
  }

  async get(id: string) {
    const row = await this.broadcasts.findOneBy({ id });
    if (!row) throw notFound('No broadcast with that ID');
    return { status: 'success', message: 'OK', data: view(row) };
  }

  async create(dto: CreateBroadcastDto, actor: AuditActor) {
    const scheduledFor = dto.scheduledFor ? new Date(dto.scheduledFor) : null;
    if (scheduledFor) {
      const ahead = scheduledFor.getTime() - Date.now();
      if (ahead <= 0) {
        throw validationFailed(
          'scheduledFor must be in the future; leave it out to send now',
        );
      }
      if (ahead > MAX_AHEAD_MS) {
        throw validationFailed(
          'A broadcast can be scheduled up to 30 days ahead',
        );
      }
    }
    const campusIds =
      dto.audience.type === 'campuses'
        ? [...new Set(dto.audience.campusIds ?? [])]
        : [];
    if (campusIds.length) {
      const found = await this.dataSource.manager.countBy(Campus, {
        id: In(campusIds),
      });
      if (found !== campusIds.length) {
        throw validationFailed('One of the campuses doesn’t exist');
      }
    }

    const { row, auditLogId } = await this.dataSource.transaction(
      async (manager) => {
        const row = await manager.save(
          manager.create(Broadcast, {
            title: dto.title,
            body: dto.body,
            audienceType: dto.audience.type,
            campusIds,
            // "Send now" is claimed straight away, below
            status: scheduledFor ? 'scheduled' : 'sending',
            scheduledFor,
            sendingAt: scheduledFor ? null : new Date(),
            createdById: actor.staff.id,
            createdByName: actor.staff.name.slice(0, 120),
          }),
        );
        const auditLogId = await this.audit.record(
          actor,
          {
            action: 'broadcast.create',
            target: { type: 'broadcast', id: row.id, label: row.title },
            reason: dto.reason,
            after: {
              title: row.title,
              body: row.body,
              audience: audienceOf(row),
              scheduledFor,
            },
          },
          manager,
        );
        return { row, auditLogId };
      },
    );

    // After the commit, in the background: a big audience takes a while
    if (!scheduledFor) void this.deliver(row.id);

    return {
      status: 'success',
      message: scheduledFor
        ? `Scheduled for ${scheduledFor.toISOString()}`
        : 'Sending now',
      auditLogId,
      data: view(row),
    };
  }

  // Only one still waiting for its time
  async cancel(id: string, reason: string, actor: AuditActor) {
    const auditLogId = await this.dataSource.transaction(async (manager) => {
      const row = await manager.findOne(Broadcast, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!row) throw notFound('No broadcast with that ID');
      if (row.status !== 'scheduled') {
        throw new AdminError(
          HttpStatus.CONFLICT,
          'INVALID_STATE',
          `This broadcast is ${row.status}, so it can't be cancelled`,
        );
      }
      await manager.update(Broadcast, { id }, { status: 'cancelled' });
      return this.audit.record(
        actor,
        {
          action: 'broadcast.cancel',
          target: { type: 'broadcast', id, label: row.title },
          reason,
          before: { status: 'scheduled', scheduledFor: row.scheduledFor },
          after: { status: 'cancelled' },
        },
        manager,
      );
    });
    const { data } = await this.get(id);
    return {
      status: 'success',
      message: 'Broadcast cancelled',
      auditLogId,
      data,
    };
  }

  // Run every minute: claims and sends what's due, and gives up on any
  // broadcast left "sending" by a server that stopped
  async sweep(now = new Date()) {
    await this.broadcasts.update(
      {
        status: 'sending',
        sendingAt: LessThan(new Date(now.getTime() - STUCK_MS)),
      },
      {
        status: 'failed',
        failure:
          'Sending was cut off (the server restarted). Some people may have got it; send a new one if needed',
      },
    );
    const due = await this.broadcasts.find({
      where: { status: 'scheduled', scheduledFor: LessThanOrEqual(now) },
      select: ['id'],
      order: { scheduledFor: 'ASC' },
    });
    for (const { id } of due) {
      const claimed = await this.broadcasts.update(
        { id, status: 'scheduled' },
        { status: 'sending', sendingAt: new Date() },
      );
      if (claimed.affected) await this.deliver(id);
    }
  }

  // Saves it to every recipient's Notifications list and pushes it to their
  // phones, then records the numbers. Never throws
  async deliver(id: string) {
    try {
      const row = await this.broadcasts.findOneByOrFail({ id });
      const userIds = await this.audienceIds(row);
      let delivered = 0;
      for (let i = 0; i < userIds.length; i += BATCH) {
        const batch = userIds.slice(i, i + BATCH);
        await this.notifications.create(
          ...batch.map((userId) => ({
            userId,
            type: NotificationType.BROADCAST,
            title: row.title,
            body: row.body,
            data: { broadcastId: row.id },
          })),
        );
        const accepted = await this.push.sendToUsers(batch, {
          title: row.title,
          body: row.body,
          data: { type: 'broadcast', broadcastId: row.id },
        });
        delivered += accepted.size;
      }
      await this.broadcasts.update(
        { id },
        {
          status: 'sent',
          sentAt: new Date(),
          recipients: userIds.length,
          delivered,
        },
      );
    } catch (error) {
      this.logger.error(`Broadcast ${id} failed`, error as Error);
      await this.broadcasts
        .update(
          { id },
          {
            status: 'failed',
            failure:
              (error as Error).message?.slice(0, 500) || 'Sending failed',
          },
        )
        .catch(() => undefined);
    }
  }

  // Active accounts in the audience; suspended and banned ones are left out
  private async audienceIds(row: Broadcast) {
    const query = this.dataSource
      .getRepository(User)
      .createQueryBuilder('user')
      .select('user.id', 'id')
      .where('user.isActive = true')
      .andWhere(
        "(user.accountStatus IS NULL OR user.accountStatus = 'active')",
      );
    if (row.audienceType === 'campuses') {
      if (!row.campusIds.length) return [];
      query.andWhere('user.campusId IN (:...campusIds)', {
        campusIds: row.campusIds,
      });
    }
    const rows = await query.getRawMany<{ id: string }>();
    return rows.map((r) => r.id);
  }
}

const audienceOf = (row: Pick<Broadcast, 'audienceType' | 'campusIds'>) =>
  row.audienceType === 'campuses'
    ? { type: 'campuses' as const, campusIds: row.campusIds }
    : { type: 'everyone' as const };

// The contract's Broadcast
export const view = (row: Broadcast) => ({
  id: row.id,
  title: row.title,
  body: row.body,
  audience: audienceOf(row),
  status: row.status,
  scheduledFor: row.scheduledFor,
  sentAt: row.sentAt,
  recipients: row.recipients,
  delivered: row.delivered,
  createdBy: { id: row.createdById, name: row.createdByName },
  createdAt: row.createdAt,
});
