import { HttpStatus } from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  And,
  FindOperator,
  ILike,
  LessThan,
  MoreThanOrEqual,
  Raw,
} from 'typeorm';
import { AdminError } from './admin-errors';

// The list conventions of the admin contract: page (default 1), limit
// (default 20, max 100), sort (a field, "-" for descending) and search
export class AdminListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsString()
  @Matches(/^-?[A-Za-z]+$/, { message: 'sort must be a field name' })
  sort?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

// from is inclusive, to is exclusive
export class AdminDateRangeQueryDto extends AdminListQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

// Query-string booleans arrive as text
export const toBoolean = ({ value }: { value: unknown }) =>
  value === true || value === 'true'
    ? true
    : value === false || value === 'false'
      ? false
      : value;

export const validationFailed = (message: string) =>
  new AdminError(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', message);

export interface AdminSort<K extends string> {
  key: K;
  descending: boolean;
}

// Only the listed fields can be sorted on; newest first by default
export const parseSort = <K extends string>(
  sort: string | undefined,
  allowed: readonly K[],
): AdminSort<K> => {
  const text = sort ?? '-createdAt';
  const descending = text.startsWith('-');
  const key = (descending ? text.slice(1) : text) as K;
  if (!allowed.includes(key)) {
    throw validationFailed(`sort must be one of: ${allowed.join(', ')}`);
  }
  return { key, descending };
};

// handlerFactory's sort syntax is "desc-field"
export const factorySort = (column: string, descending: boolean) =>
  `${descending ? 'desc' : 'asc'}-${column}`;

export const pageOf = (dto: AdminListQueryDto) => ({
  page: dto.page ?? 1,
  limit: dto.limit ?? 20,
});

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (text: string) => UUID_PATTERN.test(text);

// "%term%" with LIKE's own wildcards taken literally
export const containing = (term: string) =>
  ILike(`%${term.replace(/[\\%_]/g, '\\$&')}%`);

// "<column> = :value" for the id, as text, so a non-UUID never reaches a
// uuid comparison
export const idEquals = (id: string) =>
  Raw((alias) => `CAST(${alias} AS text) = :idEquals`, {
    idEquals: id.toLowerCase(),
  });

export const createdBetween = (
  from?: string,
  to?: string,
): FindOperator<Date> | undefined => {
  const lower = from ? MoreThanOrEqual(new Date(from)) : undefined;
  const upper = to ? LessThan(new Date(to)) : undefined;
  if (lower && upper) return And(lower, upper);
  return lower ?? upper;
};

// Drops keys whose value is undefined, so they don't reach a where clause
export const defined = <T extends Record<string, unknown>>(where: T) =>
  Object.fromEntries(
    Object.entries(where).filter(([, value]) => value !== undefined),
  ) as Partial<T>;

export interface AdminPage<T> {
  status: 'success';
  message: string;
  total: number;
  count: number;
  pages: number;
  currentPage: number;
  nextPage: number | null;
  prevPage: number | null;
  data: T[];
}

export const listEnvelope = <T>(
  data: T[],
  count: number,
  page: number,
  limit: number,
): AdminPage<T> => {
  const pages = Math.ceil(count / limit);
  return {
    status: 'success',
    message: 'OK',
    total: data.length,
    count,
    pages,
    currentPage: page,
    nextPage: page < pages ? page + 1 : null,
    prevPage: page > 1 ? page - 1 : null,
    data,
  };
};

// Lists that mix kinds (products, services and housing) page across tables:
// each kind's first page*limit rows, sorted the same way, merged, then sliced.
// Deep pages get slower, so they're capped; filter by kind to go further
export const MAX_MERGED_ROWS = 5000;

export const mergedWindow = (page: number, limit: number) => {
  const window = page * limit;
  if (window > MAX_MERGED_ROWS) {
    throw validationFailed(
      `Only the first ${MAX_MERGED_ROWS} results can be paged through across kinds. Filter by kind or narrow the search`,
    );
  }
  return window;
};

type Comparable = string | number | Date | null | undefined;

const rank = (value: Comparable) =>
  value instanceof Date ? value.getTime() : value;

// Ties go by id, as handlerFactory's own sort does
export const compareBy =
  <T>(
    value: (item: T) => Comparable,
    descending: boolean,
    idOf: (item: T) => string = (item) => (item as { id: string }).id,
  ) =>
  (a: T, b: T) => {
    const left = rank(value(a));
    const right = rank(value(b));
    let order = 0;
    if (left !== right) {
      // Like Postgres, a missing value sorts above every other: last going
      // up, first going down. Each kind's page comes from Postgres, so the
      // merge must order rows the same way
      if (left === null || left === undefined) order = 1;
      else if (right === null || right === undefined) order = -1;
      else
        order =
          typeof left === 'string' && typeof right === 'string'
            ? left.localeCompare(right)
            : left < right
              ? -1
              : 1;
    } else {
      const [leftId, rightId] = [idOf(a), idOf(b)];
      order = leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
    }
    return descending ? -order : order;
  };

// Kobo from a naira numeric column, which Postgres returns as text
export const nairaToKobo = (naira: number | string | null | undefined) =>
  naira === null || naira === undefined ? 0 : Math.round(Number(naira) * 100);

// The contract's Reason, for actions that take only a reason: why, kept in
// the audit log
export class ActionReasonDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(10, 1000)
  reason!: string;
}
