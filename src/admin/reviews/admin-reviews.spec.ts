import { AdminReviewsService } from './admin-reviews.service';

const actor = {
  staff: { id: 'mod', name: 'Mod', role: 'moderator' },
  ip: null,
};

// Runs remove or restore against a fake review, as far as the checks go
const run = async (
  action: 'remove' | 'restore',
  moderationStatus: 'visible' | 'removed' | null,
) => {
  const manager = {
    findOne: jest.fn(() =>
      Promise.resolve(
        moderationStatus
          ? {
              id: 'r',
              rating: 2,
              moderationStatus,
              receiverId: 's',
              receiverType: 'user',
            }
          : null,
      ),
    ),
    update: jest.fn(() => Promise.resolve()),
    createQueryBuilder: jest.fn(() => {
      const qb = {
        setLock: () => qb,
        where: () => qb,
        andWhere: () => qb,
        select: () => qb,
        addSelect: () => qb,
        getOne: () => Promise.resolve({}),
        getRawOne: () => Promise.resolve({ count: '0', average: null }),
      };
      return qb;
    }),
  };
  const audit = { record: jest.fn(() => Promise.resolve('audit-1')) };
  const service = new AdminReviewsService(
    {} as never,
    {} as never,
    audit as never,
  );
  const result = await service
    .actWith(
      manager as never,
      action,
      'r',
      'A reason given',
      actor as never,
      () => new Error('missing'),
    )
    .then(
      (id) => id,
      (error: Error & { getResponse?: () => { code: string } }) =>
        error.getResponse?.().code ?? error.message,
    );
  return { result, manager, audit };
};

describe('review moderation', () => {
  it('removes a visible review and restores a removed one', async () => {
    const removed = await run('remove', 'visible');
    expect(removed.result).toBe('audit-1');
    expect(removed.manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'r' },
      expect.objectContaining({
        moderationStatus: 'removed',
        moderationReason: 'A reason given',
      }),
    );
    const restored = await run('restore', 'removed');
    expect(restored.manager.update).toHaveBeenCalledWith(
      expect.anything(),
      { id: 'r' },
      expect.objectContaining({
        moderationStatus: 'visible',
        moderationReason: null,
        moderatedById: null,
      }),
    );
  });

  it('refuses the wrong state and a missing review', async () => {
    expect((await run('remove', 'removed')).result).toBe('INVALID_STATE');
    expect((await run('restore', 'visible')).result).toBe('INVALID_STATE');
    expect((await run('remove', null)).result).toBe('missing');
  });
});
