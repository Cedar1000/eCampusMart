import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { DataSource, EntityManager, In } from 'typeorm';
import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { Report } from 'src/report/entities/report.entity';
import { Review, ReviewPartyType } from 'src/review/entities/review.entity';
import { recountRatings } from 'src/review/review.service';
import { ServiceStore } from 'src/service-store/entities/service-store.entity';
import { AdminError, notFound } from '../admin-errors';
import {
  AdminListQueryDto,
  listEnvelope,
  pageOf,
  parseSort,
  toBoolean,
} from '../admin-query';
import { AdminRefsService, partyRef, userRef } from '../admin-refs.service';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';

export class ListReviewsDto extends AdminListQueryDto {
  @IsOptional()
  @IsIn(['visible', 'removed'])
  moderationStatus?: 'visible' | 'removed';

  // The user or store it's about
  @IsOptional()
  @IsUUID()
  receiverId?: string;

  // Who wrote it: a user, or the store they wrote it as
  @IsOptional()
  @IsUUID()
  senderId?: string;

  // Only reviews with an open report
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  reported?: boolean;

  // Reviews of this many stars or fewer
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  maxRating?: number;
}

export type ReviewAction = 'remove' | 'restore';

const SORTS = ['createdAt', 'rating'] as const;

const RULES: Record<
  ReviewAction,
  {
    from: Review['moderationStatus'];
    to: Review['moderationStatus'];
    refused: string;
  }
> = {
  remove: { from: 'visible', to: 'removed', refused: 'is already removed' },
  restore: { from: 'removed', to: 'visible', refused: "isn't removed" },
};

// "2-star review", for the audit log
const labelOf = (review: Pick<Review, 'rating'>) =>
  `${Math.round(Number(review.rating))}-star review`;

// Review moderation (admin issue #22): reviews from POST /review, which the
// app lists (GET /review) and counts in ratings. A removed review leaves both;
// a restored one comes back. The reports queue (#21) removes them the same
// way. The older order ratings (POST /orders/:id/rating) aren't here
@Injectable()
export class AdminReviewsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly refs: AdminRefsService,
    private readonly audit: AdminAuditService,
  ) {}

  // Newest first by default
  async list(dto: ListReviewsDto) {
    const { page, limit } = pageOf(dto);
    const sort = parseSort(dto.sort, SORTS);
    const query = this.dataSource
      .getRepository(Review)
      .createQueryBuilder('review');

    if (dto.moderationStatus) {
      query.andWhere('review.moderationStatus = :status', {
        status: dto.moderationStatus,
      });
    }
    if (dto.receiverId) {
      query.andWhere('review.receiverId = :receiverId', {
        receiverId: dto.receiverId,
      });
    }
    if (dto.senderId) {
      query.andWhere('review.senderId = :senderId', {
        senderId: dto.senderId,
      });
    }
    if (dto.maxRating) {
      query.andWhere('review.rating <= :maxRating', {
        maxRating: dto.maxRating,
      });
    }
    if (dto.reported === true) {
      query.andWhere(
        `CAST(review.id AS text) IN (SELECT CAST("targetId" AS text) FROM "report" WHERE "targetType" = 'review' AND "status" = 'open')`,
      );
    }

    const [rows, count] = await query
      .orderBy(`review.${sort.key}`, sort.descending ? 'DESC' : 'ASC')
      .addOrderBy('review.id', sort.descending ? 'DESC' : 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return listEnvelope(await this.views(rows), count, page, limit);
  }

  async act(
    action: ReviewAction,
    id: string,
    reason: string,
    actor: AuditActor,
  ) {
    const auditLogId = await this.dataSource.transaction((manager) =>
      this.actWith(manager, action, id, reason, actor, () =>
        notFound('No review with that ID'),
      ),
    );
    const review = await this.dataSource.manager.findOneByOrFail(Review, {
      id,
    });
    const [data] = await this.views([review]);
    return {
      status: 'success',
      message:
        action === 'remove'
          ? 'Review removed; the rating is recounted without it'
          : 'Review restored; the rating counts it again',
      auditLogId,
      data,
    };
  }

  // The change, the recount and the audit entry in the caller's transaction.
  // Also used when a report is decided (admin issue #21). Returns the audit
  // log id
  async actWith(
    manager: EntityManager,
    action: ReviewAction,
    id: string,
    reason: string,
    actor: AuditActor,
    missing: () => Error,
    label?: string,
  ) {
    const rule = RULES[action];
    const review = await manager.findOne(Review, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!review) throw missing();
    if (review.moderationStatus !== rule.from) {
      throw new AdminError(
        HttpStatus.CONFLICT,
        'INVALID_STATE',
        `This review ${rule.refused}`,
      );
    }

    const removed = rule.to === 'removed';
    await manager.update(
      Review,
      { id },
      {
        moderationStatus: rule.to,
        moderationReason: removed ? reason : null,
        moderatedAt: removed ? new Date() : null,
        moderatedById: removed ? actor.staff.id : null,
        moderatedByName: removed ? actor.staff.name.slice(0, 120) : null,
      },
    );
    await recountRatings(manager, review);

    return this.audit.record(
      actor,
      {
        action: `review.${action}`,
        target: { type: 'review', id, label: label ?? labelOf(review) },
        reason,
        before: {
          moderationStatus: rule.from,
          ...(review.moderationReason
            ? { reason: review.moderationReason }
            : {}),
        },
        after: { moderationStatus: rule.to },
      },
      manager,
    );
  }

  // The contract's Review. sender is the person who wrote it: for a review
  // written as a store, the store's owner
  private async views(rows: Review[]) {
    if (!rows.length) return [];
    const storeIds = (type: ReviewPartyType) => [
      ...new Set(
        rows
          .filter((row) => row.senderType === type)
          .map((row) => row.senderId),
      ),
    ];
    const manager = this.dataSource.manager;
    const [productStores, serviceStores]: [ProductStore[], ServiceStore[]] =
      await Promise.all([
        storeIds(ReviewPartyType.PRODUCT_STORE).length
          ? manager.find(ProductStore, {
              where: { id: In(storeIds(ReviewPartyType.PRODUCT_STORE)) },
              select: ['id', 'userId'],
            })
          : [],
        storeIds(ReviewPartyType.SERVICE_STORE).length
          ? manager.find(ServiceStore, {
              where: { id: In(storeIds(ReviewPartyType.SERVICE_STORE)) },
              select: ['id', 'ownerId'],
            })
          : [],
      ]);
    const ownerOf = new Map<string, string>([
      ...productStores.map((s) => [s.id, s.userId] as [string, string]),
      ...serviceStores.map((s) => [s.id, s.ownerId] as [string, string]),
    ]);
    const personOf = (row: Review) =>
      row.senderType === ReviewPartyType.USER
        ? row.senderId
        : (ownerOf.get(row.senderId) ??
          (row.senderId === row.buyerId ? row.buyerId : row.sellerId));

    const receivers = (type: ReviewPartyType) =>
      rows.filter((r) => r.receiverType === type).map((r) => r.receiverId);
    const [
      people,
      receiverUsers,
      receiverProductStores,
      receiverServiceStores,
      reports,
    ] = await Promise.all([
      this.refs.users(rows.map(personOf)),
      this.refs.users(receivers(ReviewPartyType.USER)),
      this.refs.productStores(receivers(ReviewPartyType.PRODUCT_STORE)),
      this.refs.serviceStores(receivers(ReviewPartyType.SERVICE_STORE)),
      this.openReports(rows),
    ]);

    return rows.map((row) => ({
      id: row.id,
      rating: Math.round(Number(row.rating)),
      comment: row.body?.trim() || null,
      sender: userRef(personOf(row), people),
      receiver:
        row.receiverType === ReviewPartyType.PRODUCT_STORE
          ? partyRef('product-store', row.receiverId, receiverProductStores)
          : row.receiverType === ReviewPartyType.SERVICE_STORE
            ? partyRef('service-store', row.receiverId, receiverServiceStores)
            : partyRef(
                'user',
                row.receiverId,
                new Map([
                  [
                    row.receiverId,
                    receiverUsers.get(row.receiverId)?.name ?? '',
                  ],
                ]),
              ),
      orderId: row.orderId ?? null,
      moderationStatus: row.moderationStatus,
      openReports: reports.get(row.id) ?? 0,
      createdAt: row.createdAt,
    }));
  }

  private async openReports(rows: Review[]) {
    const found = await this.dataSource
      .getRepository(Report)
      .createQueryBuilder('report')
      .select('report.targetId', 'id')
      .addSelect('COUNT(*)', 'count')
      .where("report.targetType = 'review'")
      .andWhere("report.status = 'open'")
      .andWhere('report.targetId IN (:...ids)', {
        ids: rows.map((row) => row.id),
      })
      .groupBy('report.targetId')
      .getRawMany<{ id: string; count: string }>();
    return new Map(found.map((row) => [row.id, Number(row.count)]));
  }
}
