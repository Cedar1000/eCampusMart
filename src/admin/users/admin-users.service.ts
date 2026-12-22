import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { Raw, Repository } from 'typeorm';
import { User } from 'src/auth/entities/user.entity';
import * as factory from 'utils/handlerFactory';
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
} from '../admin-query';
import { AdminRefsService, CampusRef, fullName } from '../admin-refs.service';

export const ACCOUNT_STATUSES = ['active', 'suspended', 'banned'] as const;
export const KYC_STATUSES = [
  'unverified',
  'in_review',
  'verified',
  'declined',
] as const;

export class ListUsersDto extends AdminListQueryDto {
  @IsOptional()
  @IsUUID()
  campusId?: string;

  @IsOptional()
  @IsIn(ACCOUNT_STATUSES)
  accountStatus?: (typeof ACCOUNT_STATUSES)[number];

  @IsOptional()
  @IsIn(KYC_STATUSES)
  kycStatus?: (typeof KYC_STATUSES)[number];
}

export interface UserSummary {
  id: string;
  name: string;
  email: string;
  phoneNumber: string | null;
  photo: string | null;
  campus: CampusRef | null;
  accountStatus: (typeof ACCOUNT_STATUSES)[number];
  kycStatus: (typeof KYC_STATUSES)[number];
  createdAt: Date;
  lastLoggedIn: Date | null;
}

const SORTS = ['createdAt', 'lastLoggedIn', 'email'] as const;

// What staff may see of a user. Never the password, NIN, OTPs or tokens
export const USER_SUMMARY_FIELDS = [
  'id',
  'firstName',
  'lastName',
  'email',
  'phoneNumber',
  'countryCode',
  'photo',
  'campusId',
  'kycStatus',
  'createdAt',
  'lastLoggedIn',
].join(',');

// Name, email, phone (with or without the country code or a leading 0) or ID
// TypeORM gives Raw the column as `User.firstName` and quotes it later, so
// the second column's name is swapped in with or without quotes
export const userSearch = (term: string): Record<string, unknown>[] => {
  const text = term.trim();
  const pattern = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
  const alternatives: Record<string, unknown>[] = [
    { firstName: containing(text) },
    { lastName: containing(text) },
    { email: containing(text) },
    {
      firstName: Raw(
        (alias) =>
          `CONCAT(${alias}, ' ', ${alias.replace(/firstName("?)$/, 'lastName$1')}) ILIKE :userName`,
        { userName: pattern },
      ),
    },
  ];

  const digits = text.replace(/[\s()-]/g, '');
  if (/^\+?\d{4,}$/.test(digits)) {
    const local = digits.replace(/^\+/, '').replace(/^0/, '');
    alternatives.push(
      { phoneNumber: containing(digits.replace(/^\+/, '')) },
      { phoneNumber: containing(local) },
      {
        phoneNumber: Raw(
          (alias) =>
            `CONCAT(${alias.replace(/phoneNumber("?)$/, 'countryCode$1')}, ${alias}) LIKE :userPhone`,
          { userPhone: `%${digits}%` },
        ),
      },
    );
  }

  if (isUuid(text)) alternatives.push({ id: idEquals(text) });
  return alternatives;
};

// The app's /auth/users hides other people's email and phone, so staff read
// the table through the same handlerFactory.getAll, with their own fields
@Injectable()
export class AdminUsersService {
  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    private readonly refs: AdminRefsService,
  ) {}

  async list(dto: ListUsersDto) {
    const { page, limit } = pageOf(dto);
    const sort = parseSort(dto.sort, SORTS);
    const anyOf: Record<string, unknown>[][] = [];

    // Suspending and banning arrive with admin issue #13; until then every
    // account is active
    if (dto.accountStatus && dto.accountStatus !== 'active') anyOf.push([]);
    if (dto.search?.trim()) anyOf.push(userSearch(dto.search));

    const result = await factory.getAll(
      this.userRepo,
      {
        page: String(page),
        limit: String(limit),
        sort: factorySort(sort.key, sort.descending),
        fields: USER_SUMMARY_FIELDS,
      },
      defined({ campusId: dto.campusId, kycStatus: dto.kycStatus }),
      anyOf,
    );

    const users = result.data as User[];
    const campuses = await this.refs.campuses(users.map((u) => u.campusId));

    return listEnvelope(
      users.map((user) => toUserSummary(user, campuses)),
      result.count as number,
      page,
      limit,
    );
  }
}

export const toUserSummary = (
  user: User,
  campuses: Map<string, CampusRef>,
): UserSummary => ({
  id: user.id,
  name: fullName(user),
  email: user.email,
  phoneNumber: user.phoneNumber
    ? `${user.countryCode ?? ''}${user.phoneNumber}`
    : null,
  photo: user.photo ?? null,
  campus: (user.campusId && campuses.get(user.campusId)) || null,
  accountStatus: 'active',
  kycStatus: user.kycStatus ?? 'unverified',
  createdAt: user.createdAt,
  lastLoggedIn: user.lastLoggedIn ?? null,
});
