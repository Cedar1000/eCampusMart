import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';

// A store product needs a store, but older create and update requests could
// set isStoreProduct without one (e.g. "macbook pro m5 24gb" and "aldo men
// shoes" had isStoreProduct: true and storeId: null). The server now sets the
// flag itself; this repairs the rows already saved, once the app starts. Safe
// to run every time: once they're consistent it changes nothing.
//
// Afterwards isStoreProduct is exactly "storeId names a store that exists". A
// product whose store no longer exists keeps its listing as the owner's own
// product: the flag and the dangling storeId are cleared, nothing is deleted
@Injectable()
export class StoreProductFlagsFix implements OnApplicationBootstrap {
  private readonly logger = new Logger(StoreProductFlagsFix.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async onApplicationBootstrap() {
    try {
      await this.run();
    } catch (error) {
      // Never stop the app from starting
      this.logger.error('Repairing store product flags failed', error as Error);
    }
  }

  async run() {
    const fixed = rowsOf<{ id: string; isStoreProduct: boolean }>(
      await this.dataSource.query(`
        WITH checked AS (
          SELECT p.id,
                 EXISTS (SELECT 1 FROM product_store s WHERE s.id::text = p."storeId"::text) AS has_store
          FROM product p
        )
        UPDATE product p
        SET "isStoreProduct" = c.has_store,
            "storeId" = CASE WHEN c.has_store THEN p."storeId" ELSE NULL END
        FROM checked c
        WHERE c.id = p.id
          AND (p."isStoreProduct" IS DISTINCT FROM c.has_store
               OR (p."storeId" IS NOT NULL AND NOT c.has_store))
        RETURNING p.id, p."isStoreProduct"
      `),
    );

    if (fixed.length) {
      this.logger.log(
        `Corrected isStoreProduct on ${fixed.length} products: ${fixed
          .map(({ id, isStoreProduct }) => `${id} (${isStoreProduct})`)
          .join(', ')}`,
      );
    }

    return fixed.length;
  }
}

// Postgres UPDATE … RETURNING comes back as [rows, affected] through TypeORM
const rowsOf = <T>(result: unknown): T[] =>
  Array.isArray(result) && Array.isArray(result[0])
    ? (result[0] as T[])
    : (result as T[]);
