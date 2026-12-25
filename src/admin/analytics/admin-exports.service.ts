import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { AdminError } from '../admin-errors';
import { validationFailed } from '../admin-query';
import { AdminAuditService } from '../audit/admin-audit.service';
import type { AuditActor } from '../audit/admin-audit.service';
import { StaffRole } from '../entities/staff.entity';
import { DateRangeDto, lagosRange } from './admin-analytics.service';

export const DATASETS = [
  'users',
  'orders',
  'transactions',
  'payouts',
  'reports',
  'support-conversations',
  'audit-log',
] as const;
export type Dataset = (typeof DATASETS)[number];

const { SUPPORT, MODERATOR, FINANCE } = StaffRole;

// The roles of each dataset's list endpoint (super-admin always)
const ROLES: Record<Dataset, StaffRole[]> = {
  users: [SUPPORT, MODERATOR, FINANCE],
  orders: [SUPPORT, MODERATOR, FINANCE],
  transactions: [SUPPORT, FINANCE],
  payouts: [SUPPORT, FINANCE],
  reports: [MODERATOR],
  'support-conversations': [SUPPORT],
  'audit-log': [],
};

// A download bigger than this asks for a shorter range
export const MAX_ROWS = 100_000;

// One CSV cell. Quoted when needed, and a cell a spreadsheet would run as a
// formula (=, +, -, @, tab, return) starts with ' so it's shown as text
export const csvCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  let text =
    value instanceof Date
      ? value.toISOString()
      : typeof value === 'string'
        ? value
        : typeof value === 'number' ||
            typeof value === 'boolean' ||
            typeof value === 'bigint'
          ? value.toString()
          : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export const toCsv = (columns: string[], rows: Record<string, unknown>[]) =>
  [
    columns.join(','),
    ...rows.map((row) =>
      columns.map((column) => csvCell(row[column])).join(','),
    ),
  ].join('\n') + '\n';

// Each dataset's query: rows made in the period (Lagos days, both included),
// optionally on one campus ($3). Money in kobo, as everywhere in /admin
const QUERIES: Record<Dataset, { columns: string[]; sql: string }> = {
  users: {
    columns: [
      'id',
      'name',
      'email',
      'phoneNumber',
      'campus',
      'accountStatus',
      'kycStatus',
      'createdAt',
      'lastLoggedIn',
    ],
    sql: `SELECT u."id", TRIM(CONCAT(u."firstName", ' ', u."lastName")) AS "name", u."email",
                 u."phoneNumber", c."name" AS "campus", COALESCE(u."accountStatus", 'active') AS "accountStatus",
                 u."kycStatus", u."createdAt", u."lastLoggedIn"
            FROM "user" u LEFT JOIN "campuses" c ON CAST(c."id" AS text) = u."campusId"
           WHERE u."createdAt" >= $1 AND u."createdAt" < $2
             AND ($3::text IS NULL OR u."campusId" = $3)
           ORDER BY u."createdAt"`,
  },
  orders: {
    columns: [
      'id',
      'orderId',
      'status',
      'productId',
      'product',
      'quantity',
      'amountKobo',
      'buyerId',
      'sellerId',
      'storeId',
      'campus',
      'createdAt',
      'acceptedAt',
      'completedAt',
      'cancelledAt',
      'cancelledByRole',
    ],
    sql: `SELECT o."id", o."orderId", o."status", o."productId", p."name" AS "product", o."quantity",
                 o."amount" AS "amountKobo", o."buyerId", o."sellerId", o."storeId", c."name" AS "campus",
                 o."createdAt", o."acceptedAt", o."completedAt", o."cancelledAt", o."cancelledByRole"
            FROM "order" o
            LEFT JOIN "product" p ON CAST(p."id" AS text) = o."productId"
            LEFT JOIN "campuses" c ON CAST(c."id" AS text) = p."campusId"
           WHERE o."createdAt" >= $1 AND o."createdAt" < $2
             AND ($3::text IS NULL OR p."campusId" = $3)
           ORDER BY o."createdAt"`,
  },
  transactions: {
    columns: [
      'id',
      'reference',
      'userId',
      'type',
      'description',
      'status',
      'transferStatus',
      'amountKobo',
      'counterpartyName',
      'campus',
      'createdAt',
    ],
    sql: `SELECT t."id", t."reference", w."userId", t."type", t."description", t."status", t."transferStatus",
                 t."amount" AS "amountKobo", t."counterpartyName", c."name" AS "campus", t."createdAt"
            FROM "transaction" t
            JOIN "wallet" w ON w."id" = t."walletId"
            LEFT JOIN "user" u ON CAST(u."id" AS text) = w."userId"
            LEFT JOIN "campuses" c ON CAST(c."id" AS text) = u."campusId"
           WHERE t."createdAt" >= $1 AND t."createdAt" < $2
             AND ($3::text IS NULL OR u."campusId" = $3)
           ORDER BY t."createdAt"`,
  },
  payouts: {
    columns: [
      'id',
      'reference',
      'userId',
      'amountKobo',
      'status',
      'transferStatus',
      'accountName',
      'campus',
      'requestedAt',
      'settledAt',
      'minutesToPay',
    ],
    sql: `SELECT t."id", t."reference", w."userId", t."amount" AS "amountKobo", t."status", t."transferStatus",
                 t."counterpartyName" AS "accountName", c."name" AS "campus", t."createdAt" AS "requestedAt",
                 CASE WHEN t."status" <> 'pending' THEN t."updatedAt" END AS "settledAt",
                 CASE WHEN t."status" = 'success'
                      THEN ROUND(CAST(EXTRACT(EPOCH FROM t."updatedAt" - t."createdAt") / 60 AS numeric), 1) END AS "minutesToPay"
            FROM "transaction" t
            JOIN "wallet" w ON w."id" = t."walletId"
            LEFT JOIN "user" u ON CAST(u."id" AS text) = w."userId"
            LEFT JOIN "campuses" c ON CAST(c."id" AS text) = u."campusId"
           WHERE t."description" = 'withdraw'
             AND t."createdAt" >= $1 AND t."createdAt" < $2
             AND ($3::text IS NULL OR u."campusId" = $3)
           ORDER BY t."createdAt"`,
  },
  reports: {
    columns: [
      'id',
      'targetType',
      'targetId',
      'listingKind',
      'label',
      'category',
      'status',
      'reporterId',
      'ownerType',
      'ownerId',
      'againstUserId',
      'campus',
      'createdAt',
      'dueAt',
      'resolvedAction',
      'resolvedByName',
      'resolvedAt',
    ],
    sql: `SELECT r."id", r."targetType", r."targetId", r."listingKind", r."label", r."category", r."status",
                 r."reporterId", r."ownerType", r."ownerId", r."againstUserId", c."name" AS "campus", r."createdAt",
                 r."dueAt", r."resolvedAction", r."resolvedByName", r."resolvedAt"
            FROM "report" r
            LEFT JOIN "user" u ON u."id" = r."againstUserId"
            LEFT JOIN "campuses" c ON CAST(c."id" AS text) = u."campusId"
           WHERE r."createdAt" >= $1 AND r."createdAt" < $2
             AND ($3::text IS NULL OR u."campusId" = $3)
           ORDER BY r."createdAt"`,
  },
  'support-conversations': {
    columns: [
      'id',
      'userId',
      'status',
      'tags',
      'assigneeId',
      'orderId',
      'transactionId',
      'campus',
      'createdAt',
      'firstReplyAt',
      'resolvedAt',
      'minutesToFirstReply',
    ],
    sql: `SELECT s."id", s."userId", s."status", array_to_string(s."tags", ';') AS "tags", s."assigneeId",
                 s."orderId", s."transactionId", c."name" AS "campus", s."createdAt", s."firstReplyAt", s."resolvedAt",
                 ROUND(CAST(EXTRACT(EPOCH FROM s."firstReplyAt" - (s."createdAt" AT TIME ZONE 'UTC')) / 60 AS numeric), 1) AS "minutesToFirstReply"
            FROM "support_conversation" s
            LEFT JOIN "user" u ON CAST(u."id" AS text) = CAST(s."userId" AS text)
            LEFT JOIN "campuses" c ON CAST(c."id" AS text) = u."campusId"
           WHERE s."createdAt" >= $1 AND s."createdAt" < $2
             AND ($3::text IS NULL OR u."campusId" = $3)
           ORDER BY s."createdAt"`,
  },
  'audit-log': {
    columns: [
      'id',
      'createdAt',
      'actorName',
      'actorRole',
      'action',
      'targetType',
      'targetId',
      'targetLabel',
      'reason',
      'before',
      'after',
    ],
    sql: `SELECT a."id", a."createdAt", a."actorName", a."actorRole", a."action", a."targetType", a."targetId",
                 a."targetLabel", a."reason", a."before", a."after"
            FROM "admin_audit_log" a
           WHERE a."createdAt" >= $1 AND a."createdAt" < $2
             AND ($3::text IS NULL OR TRUE)
           ORDER BY a."createdAt"`,
  },
};

// CSV downloads (admin issue #29). Who may download each matches who may
// read its list, and every download is in the audit log
@Injectable()
export class AdminExportsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AdminAuditService,
  ) {}

  async export(dataset: Dataset, dto: DateRangeDto, actor: AuditActor) {
    if (
      actor.staff.role !== StaffRole.SUPER_ADMIN &&
      !ROLES[dataset].includes(actor.staff.role)
    ) {
      throw new AdminError(
        HttpStatus.FORBIDDEN,
        'ROLE_FORBIDDEN',
        `Your role can't download ${dataset}`,
      );
    }
    const range = lagosRange(dto.from, dto.to);
    const { columns, sql } = QUERIES[dataset];
    const rows = await this.dataSource.query<Record<string, unknown>[]>(
      `${sql} LIMIT ${MAX_ROWS + 1}`,
      [range.startsAt, range.endsAt, dto.campusId ?? null],
    );
    if (rows.length > MAX_ROWS) {
      throw validationFailed(
        `More than ${MAX_ROWS.toLocaleString('en-NG')} rows; pick a shorter range or one campus`,
      );
    }

    await this.audit.record(actor, {
      action: 'export.download',
      target: {
        type: 'export',
        id: dataset,
        label: `${dataset} ${range.from} to ${range.to}`,
      },
      after: {
        dataset,
        from: range.from,
        to: range.to,
        campusId: dto.campusId ?? null,
        rows: rows.length,
      },
    });

    return {
      filename: `${dataset}-${range.from}-${range.to}.csv`,
      csv: toCsv(columns, rows),
    };
  }
}
