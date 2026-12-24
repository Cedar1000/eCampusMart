import { FeesService } from './fees.service';
import {
  HOUSING_LISTING_FEE,
  PRODUCT_FEE_PER_UNIT,
  SERVICE_LISTING_FEE,
} from './fees.constants';

const serviceWith = (row: unknown) =>
  new FeesService({
    manager: { findOneBy: jest.fn(() => Promise.resolve(row)) },
  } as never);

describe('FeesService', () => {
  it('uses the old fees until a super-admin changes them', async () => {
    await expect(serviceWith(null).current()).resolves.toMatchObject({
      productPerUnit: PRODUCT_FEE_PER_UNIT,
      servicePerListing: SERVICE_LISTING_FEE,
      housingPerListing: HOUSING_LISTING_FEE,
      updatedById: null,
    });
  });

  it('uses the saved fees once they are changed', async () => {
    const saved = {
      id: 'listing',
      productPerUnit: 20000,
      servicePerListing: 30000,
      housingPerListing: 70000,
    };
    await expect(serviceWith(saved).current()).resolves.toBe(saved);
  });
});
