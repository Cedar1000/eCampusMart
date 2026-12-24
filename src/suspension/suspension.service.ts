import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull, LessThanOrEqual } from 'typeorm';
import { User } from 'src/auth/entities/user.entity';
import { Housing } from 'src/housing/entities/housing.entity';
import { Product } from 'src/product/entities/product.entity';
import { Service } from 'src/service/entities/service.entity';
import { UserSuspension } from './user-suspension.entity';

export const GENERIC_SUSPENSION_MESSAGE =
  'Your account has been suspended. Contact eCampusMart support if you think this is a mistake.';
export const GENERIC_BAN_MESSAGE =
  'Your account has been banned. Contact eCampusMart support if you think this is a mistake.';

// A suspension that's still in force: not lifted, and no end or an end ahead
export const isCurrent = (row: UserSuspension, now = new Date()) =>
  !row.liftedAt && (!row.until || new Date(row.until) > now);

// What the app gets instead of a token, or on any request, while the account
// is suspended or banned. It shows the "account suspended" screen from it
export const restrictedError = (row: UserSuspension) => {
  const ban = row.kind === 'ban';
  const until = row.until ? new Date(row.until) : null;
  return new ForbiddenException({
    statusCode: 403,
    message: ban
      ? 'Your account has been banned'
      : until
        ? `Your account is suspended until ${until.toISOString()}`
        : 'Your account is suspended',
    error: 'Forbidden',
    code: ban ? 'ACCOUNT_BANNED' : 'ACCOUNT_SUSPENDED',
    suspension: {
      kind: row.kind,
      messageToUser:
        row.messageToUser ??
        (ban ? GENERIC_BAN_MESSAGE : GENERIC_SUSPENSION_MESSAGE),
      until,
    },
  });
};

// Suspensions and bans as the app sees them (admin issue #13). Staff actions
// are in src/admin/users; this is what keeps a restricted user out, hides
// their listings, and ends suspensions whose time is up
@Injectable()
export class SuspensionService {
  private readonly logger = new Logger('Suspension');

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  // The user's current suspension or ban, or null
  async current(
    userId: string,
    manager: EntityManager = this.dataSource.manager,
  ) {
    const rows = await manager.find(UserSuspension, {
      where: { userId, liftedAt: IsNull() },
      order: { createdAt: 'DESC' },
    });
    return rows.find((row) => isCurrent(row)) ?? null;
  }

  // Throws the 403 the app shows the "account suspended" screen from. A
  // suspension whose time is up is ended here, so the user isn't kept out
  // until the hourly sweep
  async assertCanUse(user: Pick<User, 'id' | 'accountStatus'>) {
    if (!user.accountStatus || user.accountStatus === 'active') return;

    const row = await this.current(user.id);
    if (row) throw restrictedError(row);

    await this.endExpired(user.id);
  }

  async assertCanUseById(userId: string) {
    const user = await this.dataSource.manager.findOne(User, {
      where: { id: userId },
      select: ['id', 'accountStatus'],
    });
    if (user) await this.assertCanUse(user);
  }

  // Hides or shows all of a user's listings to everyone else
  async setListingsHidden(
    manager: EntityManager,
    userId: string,
    hidden: boolean,
  ) {
    await manager.update(Product, { userId }, { ownerSuspended: hidden });
    await manager.update(
      Service,
      { ownerId: userId },
      { ownerSuspended: hidden },
    );
    await manager.update(Housing, { userId }, { ownerSuspended: hidden });
  }

  // Ends suspensions whose `until` has passed: the account is active again and
  // its listings show. Run hourly by SuspensionSweep, and for one user when
  // they next sign in
  async endExpired(userId?: string) {
    const expired = await this.dataSource.manager.find(UserSuspension, {
      where: {
        liftedAt: IsNull(),
        until: LessThanOrEqual(new Date()),
        ...(userId ? { userId } : {}),
      },
    });

    for (const row of expired) {
      await this.dataSource.transaction(async (manager) => {
        await manager.update(
          UserSuspension,
          { id: row.id, liftedAt: IsNull() },
          {
            liftedAt: row.until ?? new Date(),
            liftReason: 'The suspension ended',
          },
        );
        // Only when nothing else still applies, such as a later ban
        if (!(await this.current(row.userId, manager))) {
          await manager.update(
            User,
            { id: row.userId },
            { accountStatus: 'active' },
          );
          await this.setListingsHidden(manager, row.userId, false);
        }
      });
    }

    if (expired.length && !userId) {
      this.logger.log(`Ended ${expired.length} expired suspensions`);
    }
    return expired.length;
  }
}
