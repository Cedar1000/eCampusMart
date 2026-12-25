import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { IsDateString, IsIn, IsOptional, IsUUID } from 'class-validator';
import { DataSource } from 'typeorm';
import { Campus } from 'src/campus/entities/campus.entity';
import { TransactionDescription } from 'src/transaction/entities/transaction.entity';
import { validationFailed } from '../admin-query';

export const INTERVALS = ['day', 'week', 'month'] as const;
export type Interval = (typeof INTERVALS)[number];

// The contract's FromRequired and ToRequired: dates, both included
export class DateRangeDto {
  @IsDateString({ strict: true })
  from!: string;

  @IsDateString({ strict: true })
  to!: string;

  @IsOptional()
  @IsUUID()
  campusId?: string;
}

export class MarketplaceAnalyticsDto extends DateRangeDto {
  @IsOptional()
  @IsIn(INTERVALS)
  interval?: Interval;
}

// Lagos is UTC+1 all year
const LAGOS_OFFSET_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_RANGE_DAYS = 366;

const LISTING_FEES = [
  TransactionDescription.PRODUCT_UPLOAD,
  TransactionDescription.RESTOCK,
  TransactionDescription.HOUSING_UPLOAD,
  TransactionDescription.SERVICE_UPLOAD,
];

// The Lagos days from and to, both included, as the instants they start and
// end at
export const lagosRange = (from: string, to: string) => {
  const start = new Date(`${from.slice(0, 10)}T00:00:00Z`);
  const last = new Date(`${to.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(last.getTime())) {
    throw validationFailed('from and to must be dates like 2026-12-01');
  }
  if (last < start) throw validationFailed('to must be on or after from');
  const days = Math.round((last.getTime() - start.getTime()) / DAY_MS) + 1;
  if (days > MAX_RANGE_DAYS) {
    throw validationFailed(`Pick at most ${MAX_RANGE_DAYS} days`);
  }
  return {
    from: start.toISOString().slice(0, 10),
    to: last.toISOString().slice(0, 10),
    startsAt: new Date(start.getTime() - LAGOS_OFFSET_MS),
    endsAt: new Date(last.getTime() + DAY_MS - LAGOS_OFFSET_MS),
  };
};

// The first day of each period from..to (dates): every day, every Monday, or
// the 1st of each month, starting with the period that holds from
export const periodStarts = (from: string, to: string, interval: Interval) => {
  const first = new Date(`${from}T00:00:00Z`);
  const last = new Date(`${to}T00:00:00Z`);
  const start = new Date(first);
  if (interval === 'week') {
    // Monday
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  } else if (interval === 'month') {
    start.setUTCDate(1);
  }
  const starts: string[] = [];
  for (const at = start; at <= last;) {
    starts.push(at.toISOString().slice(0, 10));
    if (interval === 'day') at.setUTCDate(at.getUTCDate() + 1);
    else if (interval === 'week') at.setUTCDate(at.getUTCDate() + 7);
    else at.setUTCMonth(at.getUTCMonth() + 1);
  }
  return starts;
};

// The Lagos period a time falls in, in SQL. A timestamptz column is converted
// directly; a timestamp column holds UTC
const period = (column: string, interval: Interval, hasZone: boolean) =>
  `to_char(date_trunc('${interval}', ${
    hasZone ? column : `(${column} AT TIME ZONE 'UTC')`
  } AT TIME ZONE 'Africa/Lagos'), 'YYYY-MM-DD')`;

interface Row {
  campusId: string;
  period: string;
  value: string;
  extra?: string;
}

// The Reports page's marketplace numbers (admin issue #29): one row per
// campus per period, in Lagos time, and payout times
@Injectable()
export class AdminAnalyticsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async marketplace(dto: MarketplaceAnalyticsDto) {
    const interval = dto.interval ?? 'day';
    const range = lagosRange(dto.from, dto.to);
    const campuses = await this.dataSource.manager.find(Campus, {
      where: dto.campusId ? { id: dto.campusId } : {},
      select: ['id', 'name', 'abbreviation'],
      order: { name: 'ASC' },
    });
    if (dto.campusId && !campuses.length) {
      throw validationFailed('No campus with that ID');
    }
    const starts = periodStarts(range.from, range.to, interval);

    const metrics = await Promise.all([
      this.ordersBy('createdAt', false, interval, range, dto.campusId),
      this.ordersBy('completedAt', true, interval, range, dto.campusId),
      this.ordersBy('cancelledAt', true, interval, range, dto.campusId),
      this.listingFees(interval, range, dto.campusId),
      this.newUsers(interval, range, dto.campusId),
      this.activatedSellers(interval, range, dto.campusId),
    ]);
    const [placed, completed, cancelled, fees, users, sellers] = metrics.map(
      (rows) =>
        new Map(rows.map((row) => [`${row.campusId}|${row.period}`, row])),
    );
    const num = (
      map: Map<string, Row>,
      key: string,
      field: 'value' | 'extra' = 'value',
    ) => Number(map.get(key)?.[field] ?? 0);

    const series = starts.flatMap((periodStart) =>
      campuses.map((campus) => {
        const key = `${campus.id}|${periodStart}`;
        return {
          periodStart,
          campus: {
            id: campus.id,
            name: campus.name,
            abbreviation: campus.abbreviation,
          },
          ordersPlaced: num(placed, key),
          ordersCompleted: num(completed, key),
          ordersCancelled: num(cancelled, key),
          salesKobo: num(completed, key, 'extra'),
          listingFeesKobo: num(fees, key),
          newUsers: num(users, key),
          activatedSellers: num(sellers, key),
        };
      }),
    );

    return {
      status: 'success',
      message: 'OK',
      data: {
        from: range.from,
        to: range.to,
        interval,
        series,
        payouts: await this.payouts(range, dto.campusId),
      },
    };
  }

  // Orders by the listing's campus. For completed orders, extra is their
  // value in kobo
  private ordersBy(
    column: 'createdAt' | 'completedAt' | 'cancelledAt',
    hasZone: boolean,
    interval: Interval,
    range: ReturnType<typeof lagosRange>,
    campusId?: string,
  ) {
    return this.dataSource.query<Row[]>(
      `SELECT p."campusId" AS "campusId", ${period(`o."${column}"`, interval, hasZone)} AS "period",
              COUNT(*) AS "value", COALESCE(SUM(o."amount"), 0) AS "extra"
         FROM "order" o
         JOIN "product" p ON CAST(p."id" AS text) = o."productId"
        WHERE o."${column}" >= $1 AND o."${column}" < $2
          AND ($3::text IS NULL OR p."campusId" = $3)
        GROUP BY 1, 2`,
      [range.startsAt, range.endsAt, campusId ?? null],
    );
  }

  // Successful listing fees, by the payer's campus
  private listingFees(
    interval: Interval,
    range: ReturnType<typeof lagosRange>,
    campusId?: string,
  ) {
    return this.dataSource.query<Row[]>(
      `SELECT u."campusId" AS "campusId", ${period('t."createdAt"', interval, false)} AS "period",
              COALESCE(SUM(t."amount"), 0) AS "value"
         FROM "transaction" t
         JOIN "wallet" w ON w."id" = t."walletId"
         JOIN "user" u ON CAST(u."id" AS text) = w."userId"
        WHERE t."description" = ANY($4::text[]::transaction_description_enum[])
          AND t."status" = 'success'
          AND t."createdAt" >= $1 AND t."createdAt" < $2
          AND ($3::text IS NULL OR u."campusId" = $3)
        GROUP BY 1, 2`,
      [range.startsAt, range.endsAt, campusId ?? null, LISTING_FEES],
    );
  }

  private newUsers(
    interval: Interval,
    range: ReturnType<typeof lagosRange>,
    campusId?: string,
  ) {
    return this.dataSource.query<Row[]>(
      `SELECT u."campusId" AS "campusId", ${period('u."createdAt"', interval, false)} AS "period",
              COUNT(*) AS "value"
         FROM "user" u
        WHERE u."createdAt" >= $1 AND u."createdAt" < $2
          AND ($3::text IS NULL OR u."campusId" = $3)
        GROUP BY 1, 2`,
      [range.startsAt, range.endsAt, campusId ?? null],
    );
  }

  // Users whose first product, service or housing listing went up in the
  // period, by the user's campus
  private activatedSellers(
    interval: Interval,
    range: ReturnType<typeof lagosRange>,
    campusId?: string,
  ) {
    return this.dataSource.query<Row[]>(
      `WITH firsts AS (
         SELECT owner, MIN(at) AS at FROM (
           SELECT "userId" AS owner, "createdAt" AS at FROM "product"
           UNION ALL SELECT "ownerId", "createdAt" FROM "service"
           UNION ALL SELECT "userId", "createdAt" FROM "housing"
         ) listings GROUP BY owner
       )
       SELECT u."campusId" AS "campusId", ${period('f.at', interval, false)} AS "period",
              COUNT(*) AS "value"
         FROM firsts f
         JOIN "user" u ON CAST(u."id" AS text) = f.owner
        WHERE f.at >= $1 AND f.at < $2
          AND ($3::text IS NULL OR u."campusId" = $3)
        GROUP BY 1, 2`,
      [range.startsAt, range.endsAt, campusId ?? null],
    );
  }

  // Withdrawals asked for in the period: how many, how many failed, and how
  // long the paid ones took from asking to Paystack's success
  private async payouts(
    range: ReturnType<typeof lagosRange>,
    campusId?: string,
  ) {
    const [row] = await this.dataSource.query<
      {
        count: string;
        failed: string;
        median: string | null;
        p90: string | null;
      }[]
    >(
      `SELECT COUNT(*) AS "count",
              COUNT(*) FILTER (WHERE t."status" = 'failed') AS "failed",
              percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM t."updatedAt" - t."createdAt") / 60)
                FILTER (WHERE t."status" = 'success') AS "median",
              percentile_cont(0.9) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM t."updatedAt" - t."createdAt") / 60)
                FILTER (WHERE t."status" = 'success') AS "p90"
         FROM "transaction" t
         JOIN "wallet" w ON w."id" = t."walletId"
         JOIN "user" u ON CAST(u."id" AS text) = w."userId"
        WHERE t."description" = 'withdraw'
          AND t."createdAt" >= $1 AND t."createdAt" < $2
          AND ($3::text IS NULL OR u."campusId" = $3)`,
      [range.startsAt, range.endsAt, campusId ?? null],
    );
    const minutes = (value: string | null) =>
      value === null ? null : Math.round(Number(value) * 10) / 10;
    return {
      count: Number(row?.count ?? 0),
      medianMinutes: minutes(row?.median ?? null),
      p90Minutes: minutes(row?.p90 ?? null),
      failedCount: Number(row?.failed ?? 0),
    };
  }
}
