import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { FeeSettings } from './entities/fee-settings.entity';
import {
  HOUSING_LISTING_FEE,
  PRODUCT_FEE_PER_UNIT,
  SERVICE_LISTING_FEE,
} from './fees.constants';

export const FEES_ID = 'listing';

export interface ListingFees {
  // All in kobo
  productPerUnit: number;
  servicePerListing: number;
  housingPerListing: number;
  updatedById: string | null;
  updatedByName: string | null;
  updatedAt: Date | null;
}

// The current listing fees: the saved ones, or the defaults
@Injectable()
export class FeesService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async current(
    manager: EntityManager = this.dataSource.manager,
  ): Promise<ListingFees> {
    const row = await manager.findOneBy(FeeSettings, { id: FEES_ID });
    return (
      row ?? {
        productPerUnit: PRODUCT_FEE_PER_UNIT,
        servicePerListing: SERVICE_LISTING_FEE,
        housingPerListing: HOUSING_LISTING_FEE,
        updatedById: null,
        updatedByName: null,
        updatedAt: null,
      }
    );
  }
}
