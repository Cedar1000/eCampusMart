import {
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Length,
  MaxLength,
} from 'class-validator';
import {
  DataSource,
  EntityManager,
  IsNull,
  QueryFailedError,
  Repository,
} from 'typeorm';
import { normalizeEmail } from 'src/auth/normalize-email';
import { staffInviteEmail } from 'src/emails';
import * as factory from 'utils/handlerFactory';
import { sendTemplate } from 'utils/sendEmail';
import { AdminError, notFound } from '../admin-errors';
import {
  AdminListQueryDto,
  containing,
  defined,
  factorySort,
  idEquals,
  isUuid,
  listEnvelope,
  pageOf,
  parseSort,
  validationFailed,
} from '../admin-query';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import { StaffSession } from '../entities/staff-session.entity';
import {
  Staff,
  StaffRole,
  StaffStatus,
  toStaffView,
} from '../entities/staff.entity';
import { INVITE_DAYS, inviteLink, newInvite } from './staff-invite';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// The contract's Reason: why, kept in the audit log
export class StaffReasonDto {
  @Transform(trim)
  @IsString()
  @Length(10, 1000)
  reason!: string;
}

export class ListStaffDto extends AdminListQueryDto {
  @IsOptional()
  @IsEnum(StaffRole)
  role?: StaffRole;

  @IsOptional()
  @IsEnum(StaffStatus)
  status?: StaffStatus;
}

export class InviteStaffDto extends StaffReasonDto {
  @Transform(trim)
  @IsString()
  @Length(1, 120)
  name!: string;

  @Transform(({ value }) => normalizeEmail(value))
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsEnum(StaffRole)
  role!: StaffRole;
}

export class UpdateStaffDto extends StaffReasonDto {
  @IsOptional()
  @IsEnum(StaffRole)
  role?: StaffRole;

  // "invited" only describes someone who hasn't finished signing up; it
  // can't be set
  @IsOptional()
  @IsIn([StaffStatus.ACTIVE, StaffStatus.DISABLED], {
    message: 'status must be active or disabled',
  })
  status?: StaffStatus.ACTIVE | StaffStatus.DISABLED;
}

const SORTS = ['createdAt', 'name', 'email', 'lastSignInAt'] as const;

const ROLE_NAMES: Record<StaffRole, string> = {
  [StaffRole.SUPPORT]: 'Support',
  [StaffRole.MODERATOR]: 'Moderator',
  [StaffRole.FINANCE]: 'Finance',
  [StaffRole.SUPER_ADMIN]: 'Super admin',
};

const invalidState = (message: string) =>
  new AdminError(HttpStatus.CONFLICT, 'INVALID_STATE', message);

const isUniqueViolation = (error: unknown) =>
  error instanceof QueryFailedError &&
  (error.driverError as { code?: string } | undefined)?.code === '23505';

// Staff management (contract tag Staff, admin issue #76). Super-admin only.
// Every change takes a reason and writes one audit log entry in the same
// transaction
@Injectable()
export class AdminStaffService {
  private readonly logger = new Logger('AdminStaff');

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Staff) private readonly staffRepo: Repository<Staff>,
    private readonly audit: AdminAuditService,
  ) {}

  // Search is on name, email or ID
  async list(dto: ListStaffDto) {
    const { page, limit } = pageOf(dto);
    const sort = parseSort(dto.sort, SORTS);
    const anyOf: Record<string, unknown>[][] = [];

    const term = dto.search?.trim();
    if (term) {
      anyOf.push([
        { name: containing(term) },
        { email: containing(term) },
        ...(isUuid(term) ? [{ id: idEquals(term) }] : []),
      ]);
    }

    const result = await factory.getAll(
      this.staffRepo,
      {
        page: String(page),
        limit: String(limit),
        sort: factorySort(sort.key, sort.descending),
      },
      defined({ role: dto.role, status: dto.status }),
      anyOf,
    );

    return listEnvelope(
      (result.data as Staff[]).map(toStaffView),
      result.count as number,
      page,
      limit,
    );
  }

  // The new account has no password: the email's link sets one, and two-factor
  // is set up at first sign-in. The email is sent before the transaction
  // commits, so a failed send leaves no account that can't be invited again
  async invite(dto: InviteStaffDto, actor: AuditActor) {
    if (await this.staffRepo.existsBy({ email: dto.email })) {
      throw alreadyStaff(dto.email);
    }

    const invite = newInvite();

    try {
      const { staff, auditLogId } = await this.dataSource.transaction(
        async (manager) => {
          const staff = await manager.save(
            manager.create(Staff, {
              name: dto.name,
              email: dto.email,
              role: dto.role,
              status: StaffStatus.INVITED,
              passwordHash: null,
              inviteTokenHash: invite.tokenHash,
              inviteExpiresAt: invite.expiresAt,
            }),
          );

          const auditLogId = await this.audit.record(
            actor,
            {
              action: 'staff.invite',
              target: { type: 'staff', id: staff.id, label: staff.name },
              reason: dto.reason,
              after: { name: staff.name, email: staff.email, role: staff.role },
            },
            manager,
          );

          await this.sendInvite(staff, invite.token);
          return { staff, auditLogId };
        },
      );

      return {
        status: 'success',
        message: `Invite sent to ${staff.email}`,
        auditLogId,
        data: toStaffView(
          await this.staffRepo.findOneByOrFail({ id: staff.id }),
        ),
      };
    } catch (error) {
      // Two invites for the same email at once: the second loses here
      if (isUniqueViolation(error)) throw alreadyStaff(dto.email);
      throw error;
    }
  }

  // Role, or disable and re-enable. Disabling ends every session at once; the
  // guard already refuses a disabled account's next request with STAFF_DISABLED
  async update(id: string, dto: UpdateStaffDto, actor: AuditActor) {
    if (dto.role === undefined && dto.status === undefined) {
      throw validationFailed('Give a role or a status to change');
    }
    if (id === actor.staff.id) {
      throw new AdminError(
        HttpStatus.FORBIDDEN,
        'ROLE_FORBIDDEN',
        "You can't change your own role or disable yourself",
      );
    }

    const { staff, auditLogId, message } = await this.dataSource.transaction(
      async (manager) => {
        const staff = await this.lock(manager, id);
        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};

        if (dto.role !== undefined && dto.role !== staff.role) {
          before.role = staff.role;
          after.role = dto.role;
        }

        if (dto.status !== undefined) {
          // Re-enabling someone who never finished signing up puts them
          // back to invited: they still have a password or two-factor to set
          const status =
            dto.status === StaffStatus.DISABLED
              ? StaffStatus.DISABLED
              : staff.twoFactorEnrolled
                ? StaffStatus.ACTIVE
                : StaffStatus.INVITED;

          if (status !== staff.status) {
            before.status = staff.status;
            after.status = status;
          }
        }

        if (!Object.keys(after).length) {
          throw invalidState(
            dto.status === StaffStatus.DISABLED
              ? `${staff.name} is already disabled`
              : dto.status !== undefined &&
                  staff.status !== StaffStatus.DISABLED
                ? `${staff.name} is already enabled`
                : `${staff.name} is already ${ROLE_NAMES[staff.role]}`,
          );
        }

        await manager.update(Staff, { id }, after);

        let sessionsEnded = 0;
        if (after.status === StaffStatus.DISABLED) {
          sessionsEnded = await this.endSessions(manager, id);
        }

        const auditLogId = await this.audit.record(
          actor,
          {
            action: 'staff.update',
            target: { type: 'staff', id, label: staff.name },
            reason: dto.reason,
            before,
            after: sessionsEnded ? { ...after, sessionsEnded } : after,
          },
          manager,
        );

        const message =
          after.status === StaffStatus.DISABLED
            ? `${staff.name} is disabled and signed out`
            : after.status
              ? `${staff.name} can sign in again`
              : `${staff.name} is now ${ROLE_NAMES[after.role as StaffRole]}`;

        return { staff, auditLogId, message };
      },
    );

    return {
      status: 'success',
      message,
      auditLogId,
      data: toStaffView(await this.staffRepo.findOneByOrFail({ id: staff.id })),
    };
  }

  // Lost phone: the authenticator secret is removed and every session ends.
  // At their next sign-in the password step answers enrol_totp
  async resetTwoFactor(id: string, dto: StaffReasonDto, actor: AuditActor) {
    const { staff, auditLogId } = await this.dataSource.transaction(
      async (manager) => {
        const staff = await this.lock(manager, id);

        await manager.update(
          Staff,
          { id },
          {
            totpSecret: null,
            pendingTotpSecret: null,
            lastTotpStep: null,
            twoFactorEnrolled: false,
          },
        );
        const sessionsEnded = await this.endSessions(manager, id);

        const auditLogId = await this.audit.record(
          actor,
          {
            action: 'staff.reset_2fa',
            target: { type: 'staff', id, label: staff.name },
            reason: dto.reason,
            before: { twoFactorEnrolled: staff.twoFactorEnrolled },
            after: { twoFactorEnrolled: false, sessionsEnded },
          },
          manager,
        );

        return { staff, auditLogId };
      },
    );

    return {
      status: 'success',
      message: `${staff.name} will set up two-factor again at their next sign-in`,
      auditLogId,
      data: toStaffView(await this.staffRepo.findOneByOrFail({ id: staff.id })),
    };
  }

  // The row, locked until the transaction ends, so two changes to the same
  // staff member don't both read the old values
  private async lock(manager: EntityManager, id: string) {
    const staff = await manager.findOne(Staff, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!staff) throw notFound('No staff member with that ID');
    return staff;
  }

  private async endSessions(manager: EntityManager, staffId: string) {
    const result = await manager.update(
      StaffSession,
      { staffId, revokedAt: IsNull() },
      { revokedAt: new Date() },
    );
    return result.affected ?? 0;
  }

  private async sendInvite(staff: Staff, token: string) {
    try {
      await sendTemplate(
        staff.email,
        'Your EcampusMart admin invite',
        staffInviteEmail({
          name: staff.name,
          role: ROLE_NAMES[staff.role],
          link: inviteLink(token),
          expiresInDays: INVITE_DAYS,
        }),
      );
    } catch (error) {
      this.logger.error(
        `Could not send the invite to staff ${staff.id}`,
        error,
      );
      throw new InternalServerErrorException(
        "The invite email couldn't be sent, so nobody was invited. Try again",
      );
    }
  }
}

const alreadyStaff = (email: string) =>
  invalidState(`${email} already has a staff account`);
