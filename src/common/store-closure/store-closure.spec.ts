import { assertStoreOpen } from './store-closure';

describe('closed stores', () => {
  it('lets an open store through', () => {
    expect(() => assertStoreOpen({ closedAt: null })).not.toThrow();
    expect(() => assertStoreOpen({})).not.toThrow();
    expect(() => assertStoreOpen(null)).not.toThrow();
  });

  it('refuses a closed store with STORE_CLOSED', () => {
    let response: unknown;
    try {
      assertStoreOpen({ closedAt: new Date() });
    } catch (error) {
      response = (error as { getResponse(): unknown }).getResponse();
    }
    expect(response).toEqual({
      statusCode: 403,
      message: "eCampusMart closed this store, so it can't be changed",
      error: 'Forbidden',
      code: 'STORE_CLOSED',
    });
  });
});
