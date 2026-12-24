import { BadRequestException } from '@nestjs/common';

import { ProductStore } from 'src/product-store/entities/product-store.entity';
import { Wallet } from 'src/wallet/entities/wallet.entity';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { Product } from './entities/product.entity';
import { ProductService } from './product.service';
import { DeliveryDurationUnit } from 'src/common/delivery-duration/delivery-duration';

const storeDuration = {
  deliveryDuration: 3,
  deliveryDurationUnit: DeliveryDurationUnit.DAYS,
};
const ownDuration = {
  deliveryDuration: 24,
  deliveryDurationUnit: DeliveryDurationUnit.HOURS,
};

const setup = ({
  store = { id: 'store', ...storeDuration },
  storeId = null,
}: { store?: object; storeId?: string | null } = {}) => {
  const manager = {
    findOne: jest.fn((entity: unknown) =>
      Promise.resolve(
        entity === ProductStore
          ? store
          : entity === Wallet
            ? { id: 'wallet', balance: 1_000_000 }
            : null,
      ),
    ),
    create: jest.fn((_: unknown, row: object) => row),
    save: jest.fn((_: unknown, row: object) =>
      Promise.resolve({ id: 'product', ...row }),
    ),
  };
  const current = { id: 'product', storeId, ...ownDuration };
  const productRepo = {
    manager,
    findOne: jest.fn().mockResolvedValue(current),
    findOneBy: jest.fn().mockResolvedValue(current),
    // Not a removed listing (admin issue #14)
    existsBy: jest.fn().mockResolvedValue(false),
    save: jest.fn((row: object) => Promise.resolve(row)),
  };
  const dataSource = {
    transaction: (run: (m: typeof manager) => unknown) => run(manager),
  };

  const service = new ProductService(
    productRepo as never,
    {} as never,
    {} as never,
    dataSource as never,
    {} as never,
    { create: jest.fn() } as never,
    // The default fees (admin issue #24)
    {
      current: () =>
        Promise.resolve({
          productPerUnit: 10000,
          servicePerListing: 0,
          housingPerListing: 50000,
        }),
    } as never,
  );

  return { service, manager, productRepo };
};

describe('creating a product', () => {
  const create = (service: ProductService, fields: CreateProductDto) =>
    service.create({ name: 'fan', userId: 'user', ...fields });

  it('keeps its own duration outside a store', async () => {
    const { service } = setup();

    const { data } = await create(service, ownDuration);

    expect(data).toMatchObject(ownDuration);
  });

  it("uses the store's duration, even if another is sent", async () => {
    const { service } = setup();

    const { data } = await create(service, {
      storeId: 'store',
      ...ownDuration,
    });

    expect(data).toMatchObject(storeDuration);
  });

  it('is refused, without charging, if the store has no duration', async () => {
    const { service, manager } = setup({ store: { id: 'store' } });

    await expect(create(service, { storeId: 'store' })).rejects.toThrow(
      BadRequestException,
    );
    expect(manager.save).not.toHaveBeenCalled();
  });
});

describe('updating a product', () => {
  const update = async (
    { service }: ReturnType<typeof setup>,
    dto: UpdateProductDto,
  ) => ((await service.update('product', dto)) as { data: Product }).data;

  it('changes the duration outside a store', async () => {
    await expect(update(setup(), storeDuration)).resolves.toMatchObject(
      storeDuration,
    );
  });

  it('cannot change the duration of a store product', async () => {
    await expect(
      update(setup({ storeId: 'store' }), storeDuration),
    ).resolves.toMatchObject(ownDuration);
  });

  it('keeps the duration when the same store is sent again', async () => {
    // Also covers stores without a duration, whose products stay editable
    const context = setup({ storeId: 'store', store: { id: 'store' } });

    await expect(update(context, { storeId: 'store' })).resolves.toMatchObject(
      ownDuration,
    );
  });

  it("takes the store's duration when moved into it", async () => {
    await expect(update(setup(), { storeId: 'store' })).resolves.toMatchObject(
      storeDuration,
    );
  });

  it('skips the lookup when neither is changing', async () => {
    const context = setup();

    await update(context, { viewCount: 3 });

    expect(context.productRepo.findOne).not.toHaveBeenCalled();
  });
});
