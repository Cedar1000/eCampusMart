import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { Housing } from 'src/housing/entities/housing.entity';
import { NotificationType } from 'src/notification/entities/notification.entity';
import { NotificationService } from 'src/notification/notification.service';
import { PushService } from 'src/notification/push.service';
import { Product } from 'src/product/entities/product.entity';
import { Service } from 'src/service/entities/service.entity';
import type { ModerationStatus } from 'src/suspension/listing-visibility';
import { AdminError, notFound } from '../admin-errors';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import type { ListingKind } from './admin-listing';
import { AdminFlagsService } from '../flags/admin-flags.service';
import { AdminListingsService } from './admin-listings.service';

export type ListingAction = 'hide' | 'unhide' | 'remove';
type Action = ListingAction;

const ENTITY = { product: Product, service: Service, housing: Housing };

// What each action needs the listing to be, and what it leaves it as
const RULES: Record<
  Action,
  { from: ModerationStatus[]; to: ModerationStatus; refused: string }
> = {
  hide: {
    from: ['visible'],
    to: 'hidden',
    refused: 'is already hidden or removed',
  },
  unhide: { from: ['hidden'], to: 'visible', refused: "isn't hidden" },
  remove: {
    from: ['visible', 'hidden'],
    to: 'removed',
    refused: 'is already removed',
  },
};

const KIND_NAMES: Record<ListingKind, string> = {
  product: 'product',
  service: 'service',
  housing: 'housing listing',
};

const PAST = {
  hide: 'hidden',
  unhide: 'unhidden',
  remove: 'removed',
} as const;

interface Locked {
  id: string;
  title: string;
  ownerId: string;
  moderationStatus: ModerationStatus;
  moderationReason: string | null;
}

// The seller's notification and push for a moderation decision
export const moderationNotice = (
  action: Action,
  title: string,
  reason: string,
) => {
  const name = `"${title}"`;
  if (action === 'hide') {
    return {
      title: 'Listing hidden',
      body: `Your listing ${name} was hidden by eCampusMart: ${reason}`,
    };
  }
  if (action === 'remove') {
    return {
      title: 'Listing removed',
      body: `Your listing ${name} was removed by eCampusMart: ${reason}`,
    };
  }
  return {
    title: 'Listing visible again',
    body: `Your listing ${name} is visible to buyers again.`,
  };
};

// Hide, unhide and remove a listing (admin issue #14). Each takes a reason,
// writes one audit log entry in the same transaction as the change, tells the
// seller, and answers with the updated ListingDetail
@Injectable()
export class AdminListingActionsService {
  private readonly logger = new Logger('AdminListingActions');

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AdminAuditService,
    private readonly listings: AdminListingsService,
    private readonly notifications: NotificationService,
    private readonly push: PushService,
    private readonly flags: AdminFlagsService,
  ) {}

  async act(
    action: Action,
    kind: ListingKind,
    id: string,
    reason: string,
    actor: AuditActor,
  ) {
    const { listing, auditLogId } = await this.dataSource.transaction(
      (manager) => this.actWith(manager, action, kind, id, reason, actor),
    );

    await this.tellSeller(action, kind, listing, reason);

    const { data } = await this.listings.get(kind, id);
    const verb = { hide: 'hidden', unhide: 'visible again', remove: 'removed' };
    return {
      status: 'success',
      message: `"${listing.title}" is ${verb[action]}`,
      auditLogId,
      data,
    };
  }

  // The change and its audit entry in the caller's transaction, also used
  // when a report is decided (admin issue #21). Call tellSeller after the
  // commit
  async actWith(
    manager: EntityManager,
    action: Action,
    kind: ListingKind,
    id: string,
    reason: string,
    actor: AuditActor,
  ) {
    const rule = RULES[action];
    const listing = await this.lock(manager, kind, id);
    if (!rule.from.includes(listing.moderationStatus)) {
      throw new AdminError(
        HttpStatus.CONFLICT,
        'INVALID_STATE',
        `This ${KIND_NAMES[kind]} ${rule.refused}`,
      );
    }

    const visible = rule.to === 'visible';
    await manager.update(
      ENTITY[kind],
      { id },
      {
        moderationStatus: rule.to,
        moderationReason: visible ? null : reason,
        moderatedAt: visible ? null : new Date(),
        moderatedById: visible ? null : actor.staff.id,
        moderatedByName: visible ? null : actor.staff.name.slice(0, 120),
      },
    );

    if (rule.to !== 'visible') {
      await this.flags.markActioned(
        manager,
        [{ type: 'listing', id }],
        actor,
        `listing.${action}`,
      );
    }

    const auditLogId = await this.audit.record(
      actor,
      {
        action: `listing.${action}`,
        target: { type: 'listing', id, label: listing.title },
        reason,
        before: {
          kind,
          moderationStatus: listing.moderationStatus,
          ...(listing.moderationReason
            ? { reason: listing.moderationReason }
            : {}),
        },
        after: { kind, moderationStatus: rule.to },
      },
      manager,
    );
    return { listing, auditLogId };
  }

  // The listing row, locked until the transaction ends, so two moderators
  // acting at once don't both read the old state
  private async lock(
    manager: EntityManager,
    kind: ListingKind,
    id: string,
  ): Promise<Locked> {
    const missing = () => notFound(`No ${kind} listing with that ID`);
    const lock = { mode: 'pessimistic_write' as const };
    const common = ['id', 'moderationStatus', 'moderationReason'] as const;

    if (kind === 'product') {
      const row = await manager.findOne(Product, {
        where: { id },
        select: [...common, 'name', 'userId'],
        lock,
      });
      if (!row) throw missing();
      return { ...row, title: row.name, ownerId: row.userId };
    }
    if (kind === 'service') {
      const row = await manager.findOne(Service, {
        where: { id },
        select: [...common, 'title', 'ownerId'],
        lock,
      });
      if (!row) throw missing();
      return { ...row, title: row.title ?? '', ownerId: row.ownerId ?? '' };
    }
    const row = await manager.findOne(Housing, {
      where: { id },
      select: [...common, 'title', 'userId'],
      lock,
    });
    if (!row) throw missing();
    return { ...row, ownerId: row.userId };
  }

  // A saved notification and a push. Never fails the action
  async tellSeller(
    action: Action,
    kind: ListingKind,
    listing: Locked,
    reason: string,
  ) {
    const notice = moderationNotice(action, listing.title, reason);
    const data = {
      kind,
      listingId: listing.id,
      action: PAST[action],
      reason: action === 'unhide' ? null : reason,
    };
    try {
      await this.notifications.create({
        userId: listing.ownerId,
        type: NotificationType.LISTING_MODERATED,
        ...notice,
        data,
      });
      await this.push.send([listing.ownerId], {
        ...notice,
        data: { type: 'listing-moderated', ...data },
      });
    } catch (error) {
      this.logger.error(
        `Telling the seller of ${kind} ${listing.id} failed`,
        error as Error,
      );
    }
  }
}
