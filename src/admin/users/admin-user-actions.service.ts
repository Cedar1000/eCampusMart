import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import { DataSource, EntityManager, IsNull } from 'typeorm';
import { User } from 'src/auth/entities/user.entity';
import { ChatGateway } from 'src/chat/chat.gateway';
import { PushToken } from 'src/notification/entities/push-token.entity';
import { SuspensionService } from 'src/suspension/suspension.service';
import {
  SuspensionKind,
  UserSuspension,
} from 'src/suspension/user-suspension.entity';
import { AdminError, notFound } from '../admin-errors';
import { validationFailed } from '../admin-query';
import { fullName } from '../admin-refs.service';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import { AdminFlagsService } from '../flags/admin-flags.service';
import { AdminUsersService } from './admin-users.service';
import { HttpStatus } from '@nestjs/common';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// The contract's Reason: why, kept in the audit log
export class UserActionReasonDto {
  @Transform(trim)
  @IsString()
  @Length(10, 1000)
  reason!: string;
}

export class SuspendUserDto extends UserActionReasonDto {
  // None: until it's lifted
  @IsOptional()
  @IsDateString()
  until?: string | null;

  // Shown on the app's "account suspended" screen; empty for the generic text
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  messageToUser?: string;
}

const invalidState = (message: string) =>
  new AdminError(HttpStatus.CONFLICT, 'INVALID_STATE', message);

type Locked = Pick<User, 'id' | 'firstName' | 'lastName' | 'accountStatus'>;

// Suspend, unsuspend, ban, unban, force logout and clear a PIN lock (admin
// issue #13). Each takes a reason and writes one audit log entry in the same
// transaction as the change, then answers with the updated UserDetail
@Injectable()
export class AdminUserActionsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly suspensions: SuspensionService,
    private readonly audit: AdminAuditService,
    private readonly users: AdminUsersService,
    private readonly chatGateway: ChatGateway,
    private readonly flags: AdminFlagsService,
  ) {}

  // Signs them out everywhere and hides their listings until it ends
  async suspend(id: string, dto: SuspendUserDto, actor: AuditActor) {
    const until = dto.until ? new Date(dto.until) : null;
    if (until && until <= new Date()) {
      throw validationFailed('until must be in the future');
    }

    const { name, auditLogId } = await this.dataSource.transaction((manager) =>
      this.suspendWith(manager, id, { ...dto, until }, actor),
    );

    await this.endSessions(id);
    return this.answer(
      id,
      auditLogId,
      until
        ? `${name} is suspended until ${until.toISOString()}`
        : `${name} is suspended until the suspension is lifted`,
    );
  }

  // The suspension in the caller's transaction, also used when a report is
  // decided (admin issue #21). Call endSessions after the commit
  async suspendWith(
    manager: EntityManager,
    id: string,
    dto: { reason: string; until: Date | null; messageToUser?: string | null },
    actor: AuditActor,
  ) {
    const user = await this.lock(manager, id);
    const current = await this.suspensions.current(id, manager);
    if (current) {
      throw invalidState(
        `${fullName(user)} is already ${current.kind === 'ban' ? 'banned' : 'suspended'}`,
      );
    }

    const row = await this.restrict(manager, user, 'suspension', actor, {
      reason: dto.reason,
      until: dto.until,
      messageToUser: dto.messageToUser || null,
    });
    await this.flags.markActionedForUser(manager, id, actor, 'user.suspend');

    const auditLogId = await this.audit.record(
      actor,
      {
        action: 'user.suspend',
        target: { type: 'user', id, label: fullName(user) },
        reason: dto.reason,
        before: { accountStatus: user.accountStatus ?? 'active' },
        after: {
          accountStatus: 'suspended',
          until: row.until,
          messageToUser: row.messageToUser,
        },
      },
      manager,
    );
    return { name: fullName(user), auditLogId };
  }

  async unsuspend(id: string, dto: UserActionReasonDto, actor: AuditActor) {
    const { name, auditLogId } = await this.dataSource.transaction(
      async (manager) => {
        const user = await this.lock(manager, id);
        const current = await this.suspensions.current(id, manager);
        if (current?.kind !== 'suspension') {
          throw invalidState(
            current?.kind === 'ban'
              ? `${fullName(user)} is banned, not suspended`
              : `${fullName(user)} isn't suspended`,
          );
        }

        await this.lift(manager, current, actor, dto.reason);
        const auditLogId = await this.audit.record(
          actor,
          {
            action: 'user.unsuspend',
            target: { type: 'user', id, label: fullName(user) },
            reason: dto.reason,
            before: { accountStatus: 'suspended', until: current.until },
            after: { accountStatus: 'active' },
          },
          manager,
        );
        return { name: fullName(user), auditLogId };
      },
    );
    return this.answer(id, auditLogId, `${name} can use their account again`);
  }

  // A suspension with no end. A current suspension is replaced. Their NIN
  // check stays verified, so the NIN can't be verified on another account
  async ban(id: string, dto: UserActionReasonDto, actor: AuditActor) {
    const { name, auditLogId } = await this.dataSource.transaction((manager) =>
      this.banWith(manager, id, dto.reason, actor),
    );

    await this.endSessions(id);

    return this.answer(id, auditLogId, `${name} is banned`);
  }

  // The ban in the caller's transaction, also used when a report is decided
  // (admin issue #21). Call endSessions after the commit
  async banWith(
    manager: EntityManager,
    id: string,
    reason: string,
    actor: AuditActor,
  ) {
    const user = await this.lock(manager, id);

    const current = await this.suspensions.current(id, manager);

    if (current?.kind === 'ban') {
      throw invalidState(`${fullName(user)} is already banned`);
    }

    if (current) {
      await this.lift(manager, current, actor, 'Replaced by a ban');
    }

    await this.restrict(manager, user, 'ban', actor, {
      reason,
      until: null,
      messageToUser: null,
    });
    await this.flags.markActionedForUser(manager, id, actor, 'user.ban');

    const auditLogId = await this.audit.record(
      actor,
      {
        action: 'user.ban',
        target: { type: 'user', id, label: fullName(user) },
        reason,
        before: {
          accountStatus: current ? 'suspended' : 'active',
          ...(current ? { until: current.until } : {}),
        },
        after: { accountStatus: 'banned' },
      },
      manager,
    );
    return { name: fullName(user), auditLogId };
  }

  async unban(id: string, dto: UserActionReasonDto, actor: AuditActor) {
    const { name, auditLogId } = await this.dataSource.transaction(
      async (manager) => {
        const user = await this.lock(manager, id);
        const current = await this.suspensions.current(id, manager);
        if (current?.kind !== 'ban') {
          throw invalidState(`${fullName(user)} isn't banned`);
        }

        await this.lift(manager, current, actor, dto.reason);
        const auditLogId = await this.audit.record(
          actor,
          {
            action: 'user.unban',
            target: { type: 'user', id, label: fullName(user) },
            reason: dto.reason,
            before: { accountStatus: 'banned' },
            after: { accountStatus: 'active' },
          },
          manager,
        );
        return { name: fullName(user), auditLogId };
      },
    );
    return this.answer(id, auditLogId, `${name} can use their account again`);
  }

  // Ends every session: tokens stop working, sockets close, pushes stop
  async forceLogout(id: string, dto: UserActionReasonDto, actor: AuditActor) {
    const { name, auditLogId } = await this.dataSource.transaction(
      async (manager) => {
        const user = await this.lock(manager, id);
        await manager.increment(User, { id }, 'tokenVersion', 1);
        const auditLogId = await this.audit.record(
          actor,
          {
            action: 'user.force_logout',
            target: { type: 'user', id, label: fullName(user) },
            reason: dto.reason,
            after: { signedOutEverywhere: true },
          },
          manager,
        );
        return { name: fullName(user), auditLogId };
      },
    );

    await this.endSessions(id);
    return this.answer(id, auditLogId, `${name} is signed out everywhere`);
  }

  // Resets the wrong-PIN count and the lock. The PIN itself is untouched
  async clearPinLock(id: string, dto: UserActionReasonDto, actor: AuditActor) {
    const { name, auditLogId } = await this.dataSource.transaction(
      async (manager) => {
        const user = await manager.findOne(User, {
          where: { id },
          select: [
            'id',
            'firstName',
            'lastName',
            'transactionPinAttempts',
            'transactionPinLockedUntil',
          ],
          lock: { mode: 'pessimistic_write' },
        });
        if (!user) throw notFound('No user with that ID');

        const attempts = user.transactionPinAttempts ?? 0;
        const lockedUntil = user.transactionPinLockedUntil ?? null;
        const locked = !!lockedUntil && new Date(lockedUntil) > new Date();
        if (!locked && attempts === 0) {
          throw invalidState(`${fullName(user)}'s PIN isn't locked`);
        }

        await manager.update(
          User,
          { id },
          { transactionPinAttempts: 0, transactionPinLockedUntil: null },
        );
        const auditLogId = await this.audit.record(
          actor,
          {
            action: 'user.clear_pin_lock',
            target: { type: 'user', id, label: fullName(user) },
            reason: dto.reason,
            before: { failedAttempts: attempts, lockedUntil },
            after: { failedAttempts: 0, lockedUntil: null },
          },
          manager,
        );
        return { name: fullName(user), auditLogId };
      },
    );
    return this.answer(id, auditLogId, `${name}'s PIN lock is cleared`);
  }

  // The user row, locked until the transaction ends, so two actions on the
  // same user don't both read the old state
  private async lock(manager: EntityManager, id: string): Promise<Locked> {
    const user = await manager.findOne(User, {
      where: { id },
      select: ['id', 'firstName', 'lastName', 'accountStatus'],
      lock: { mode: 'pessimistic_write' },
    });
    if (!user) throw notFound('No user with that ID');
    return user;
  }

  // A new suspension or ban: the account is blocked, its sessions end and
  // its listings are hidden
  private async restrict(
    manager: EntityManager,
    user: Locked,
    kind: SuspensionKind,
    actor: AuditActor,
    fields: Pick<UserSuspension, 'reason' | 'until' | 'messageToUser'>,
  ) {
    const row = await manager.save(
      manager.create(UserSuspension, {
        userId: user.id,
        kind,
        ...fields,
        staffId: actor.staff.id,
        staffName: actor.staff.name.slice(0, 120),
      }),
    );
    await manager.update(
      User,
      { id: user.id },
      { accountStatus: kind === 'ban' ? 'banned' : 'suspended' },
    );
    await manager.increment(User, { id: user.id }, 'tokenVersion', 1);
    await this.suspensions.setListingsHidden(manager, user.id, true);
    return row;
  }

  private async lift(
    manager: EntityManager,
    row: UserSuspension,
    actor: AuditActor,
    reason: string,
  ) {
    await manager.update(
      UserSuspension,
      { id: row.id, liftedAt: IsNull() },
      {
        liftedAt: new Date(),
        liftedById: actor.staff.id,
        liftedByName: actor.staff.name.slice(0, 120),
        liftReason: reason,
      },
    );
    await manager.update(User, { id: row.userId }, { accountStatus: 'active' });
    await this.suspensions.setListingsHidden(manager, row.userId, false);
  }

  // After the commit: close their sockets and stop pushes, like logging out
  async endSessions(userId: string) {
    await this.dataSource.manager.delete(PushToken, { userId });
    this.chatGateway.disconnectUser(userId);
  }

  private async answer(id: string, auditLogId: string, message: string) {
    const { data } = await this.users.get(id);
    return { status: 'success', message, auditLogId, data };
  }
}
