import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

// Signup used to save emails as typed, while login lowercases them, so someone
// who signed up as Ada@Example.com couldn't log in by email. This lowercases
// those emails once the app starts. It's safe to run every time: once they're
// all lowercase it changes nothing.
//
// An email isn't changed if its lowercase form is already another account's
// (two accounts that differ only in case). Those need a person to decide which
// to keep, so their ids are logged instead.
@Injectable()
export class LowercaseEmailsFix implements OnApplicationBootstrap {
  private readonly logger = new Logger(LowercaseEmailsFix.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async onApplicationBootstrap() {
    try {
      await this.run();
    } catch (error) {
      // Never stop the app from starting
      this.logger.error('Lowercasing emails failed', error as Error);
    }
  }

  async run() {
    const changed: { id: string }[] = await this.dataSource
      .query(
        `
      UPDATE "user" u
      SET email = LOWER(TRIM(u.email))
      WHERE u.email <> LOWER(TRIM(u.email))
        AND NOT EXISTS (
          SELECT 1 FROM "user" o
          WHERE o.id <> u.id AND LOWER(TRIM(o.email)) = LOWER(TRIM(u.email))
        )
      RETURNING u.id
    `,
      )
      .then((result: unknown) => rowsOf<{ id: string }>(result));

    if (changed.length) {
      this.logger.log(`Lowercased the email of ${changed.length} accounts`);
    }

    const clashes = await this.dataSource.query<{ ids: string[] }[]>(`
      SELECT array_agg(id ORDER BY "createdAt") AS ids
      FROM "user"
      GROUP BY LOWER(TRIM(email))
      HAVING COUNT(*) > 1
    `);

    for (const { ids } of clashes) {
      this.logger.warn(
        `Accounts ${ids.join(', ')} have the same email apart from capitals. ` +
          'Logging in by email only finds one written all in lowercase: merge or remove the others.',
      );
    }

    return { changed: changed.length, clashes: clashes.length };
  }
}

// Postgres UPDATE … RETURNING comes back as [rows, affected] through TypeORM
const rowsOf = <T>(result: unknown): T[] =>
  Array.isArray(result) && Array.isArray(result[0])
    ? (result[0] as T[])
    : (result as T[]);
