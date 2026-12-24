import { BlockService, blockedError } from './block.service';

const serviceWith = (blocked: boolean) => {
  const exists = jest.fn(() => Promise.resolve(blocked));
  const service = new BlockService(
    { exists } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, exists };
};

describe('BlockService', () => {
  it('checks both directions', async () => {
    const { service, exists } = serviceWith(true);
    await expect(service.between('a', 'b')).resolves.toBe(true);
    expect(exists).toHaveBeenCalledWith({
      where: [
        { blockerId: 'a', blockedId: 'b' },
        { blockerId: 'b', blockedId: 'a' },
      ],
    });
  });

  it('never blocks someone from themselves or without both people', async () => {
    const { service, exists } = serviceWith(true);
    await expect(service.between('a', 'a')).resolves.toBe(false);
    await expect(service.between(undefined, 'b')).resolves.toBe(false);
    await expect(service.between('a', null)).resolves.toBe(false);
    expect(exists).not.toHaveBeenCalled();
  });

  it("answers a blocked person's listing page like a missing one", async () => {
    const page = { data: { id: 'p', userId: 'seller' } };
    await expect(
      serviceWith(true).service.hideFrom('buyer')(page),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      serviceWith(false).service.hideFrom('buyer')(page),
    ).resolves.toBe(page);
    // A service's owner is ownerId
    const { service, exists } = serviceWith(true);
    await expect(
      service.hideFrom('buyer')({ data: { ownerId: 'seller' } }),
    ).rejects.toMatchObject({ status: 404 });
    expect(exists).toHaveBeenCalled();
  });

  it('tells the app why a message was refused', () => {
    expect(blockedError().getResponse()).toMatchObject({
      statusCode: 403,
      code: 'USER_BLOCKED',
    });
  });
});
