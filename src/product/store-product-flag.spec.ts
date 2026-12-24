import { ProductController } from './product.controller';

describe('isStoreProduct is set by the server', () => {
  const service = { create: jest.fn(), update: jest.fn() };
  const controller = new ProductController(service as never, {} as never);
  const user = { id: 'user-1', campusId: 'campus-1' } as never;

  beforeEach(() => jest.clearAllMocks());

  it('ignores isStoreProduct: true on a product without a store', async () => {
    await controller.create({ name: 'macbook', isStoreProduct: true }, user);

    expect(service.create).toHaveBeenCalledWith(
      expect.objectContaining({ isStoreProduct: false }),
    );
  });

  it('makes a product with a store a store product', async () => {
    await controller.create({ name: 'shoes', storeId: 'store-1' }, user);

    expect(service.create).toHaveBeenCalledWith(
      expect.objectContaining({ isStoreProduct: true, storeId: 'store-1' }),
    );
  });

  it("doesn't let an edit set the flag on its own", async () => {
    await controller.update('p-1', { isStoreProduct: true });

    const [, changes] = service.update.mock.calls[0] as [string, object];
    expect(changes).not.toHaveProperty('isStoreProduct');
  });

  it('turns the flag off when the product leaves its store', async () => {
    await controller.update('p-1', { storeId: null } as unknown as Parameters<
      typeof controller.update
    >[1]);

    expect(service.update).toHaveBeenCalledWith('p-1', {
      storeId: null,
      isStoreProduct: false,
    });
  });

  it('turns it on when the product moves into a store', async () => {
    await controller.update('p-1', { storeId: 'store-1' });

    expect(service.update).toHaveBeenCalledWith('p-1', {
      storeId: 'store-1',
      isStoreProduct: true,
    });
  });
});
