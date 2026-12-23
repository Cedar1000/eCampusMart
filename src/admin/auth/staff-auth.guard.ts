import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { Request } from 'express';
import { Repository } from 'typeorm';
import { AdminError, unauthenticated } from '../admin-errors';
import { StaffSession } from '../entities/staff-session.entity';
import { Staff, StaffRole, StaffStatus } from '../entities/staff.entity';
import { verifyAccessToken } from './staff-tokens';

export interface StaffRequest extends Request {
  staff?: Staff;
  staffSessionId?: string;
}

const ROLES_KEY = 'staffRoles';
const PUBLIC_KEY = 'staffPublic';

// Roles allowed besides super_admin, who may call everything (the contract's x-roles)
export const StaffRoles = (...roles: StaffRole[]) =>
  SetMetadata(ROLES_KEY, roles);

// Sign-in and the two-factor steps: no staff token yet
export const StaffPublic = () => SetMetadata(PUBLIC_KEY, true);

export const CurrentStaff = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<StaffRequest>().staff,
);

export const CurrentStaffSession = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) =>
    ctx.switchToHttp().getRequest<StaffRequest>().staffSessionId,
);

const sessionExpired = () =>
  new AdminError(
    HttpStatus.UNAUTHORIZED,
    'SESSION_EXPIRED',
    'Your session has ended, please sign in again',
  );

// Every /admin/* controller uses this instead of the app's user middleware.
// The web app hiding things is only a convenience: this is the check
@Injectable()
export class StaffAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectRepository(Staff) private readonly staffRepo: Repository<Staff>,
    @InjectRepository(StaffSession)
    private readonly sessionRepo: Repository<StaffSession>,
  ) {}

  async canActivate(context: ExecutionContext) {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) {
      return true;
    }

    const request = context.switchToHttp().getRequest<StaffRequest>();
    const [scheme, token] = (request.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw unauthenticated();

    // A user token, a challenge or anything else not signed for staff
    const claims = verifyAccessToken(token);
    if (claims === 'expired') throw sessionExpired();
    if (!claims) throw unauthenticated();

    // The account before the session: disabling someone also ends their
    // sessions, and their next request should say why
    const staff = await this.staffRepo.findOneBy({ id: claims.staffId });
    if (!staff) throw sessionExpired();
    if (staff.status === StaffStatus.DISABLED) {
      throw new AdminError(
        HttpStatus.FORBIDDEN,
        'STAFF_DISABLED',
        'This staff account has been disabled',
      );
    }

    const session = await this.sessionRepo.findOneBy({ id: claims.sessionId });
    if (
      !session ||
      session.staffId !== claims.staffId ||
      session.revokedAt ||
      session.expiresAt.getTime() <= Date.now()
    ) {
      throw sessionExpired();
    }

    const roles =
      this.reflector.getAllAndOverride<StaffRole[]>(ROLES_KEY, targets) ?? [];
    if (staff.role !== StaffRole.SUPER_ADMIN && !roles.includes(staff.role)) {
      throw new AdminError(
        HttpStatus.FORBIDDEN,
        'ROLE_FORBIDDEN',
        'Your role does not allow this',
      );
    }

    request.staff = staff;
    request.staffSessionId = session.id;

    return true;
  }
}
