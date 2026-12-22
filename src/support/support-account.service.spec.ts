import { UserRole } from 'src/auth/entities/user.entity';
import {
  SUPPORT_EMAIL,
  SupportAccountService,
} from './support-account.service';

const repo = (found: ({ id: string } | null)[], save: jest.Mock) => {
  const findOne = jest.fn();
  found.forEach((value) => findOne.mockResolvedValueOnce(value));
  return {
    findOne,
    save,
    create: jest.fn((value: unknown) => value),
  };
};

describe('SupportAccountService', () => {
  it('finds the existing account by role and email, once', async () => {
    const r = repo([{ id: 'support' }], jest.fn());
    const service = new SupportAccountService(r as never);
    await expect(service.id()).resolves.toBe('support');
    await expect(service.id()).resolves.toBe('support');
    expect(r.findOne).toHaveBeenCalledTimes(1);
    expect(r.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { role: UserRole.SUPPORT, email: SUPPORT_EMAIL },
      }),
    );
  });

  it('creates an account that cannot sign in', async () => {
    const save = jest.fn((value: object) =>
      Promise.resolve({ ...value, id: 'new' }),
    );
    const service = new SupportAccountService(repo([null], save) as never);
    await expect(service.id()).resolves.toBe('new');
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        email: SUPPORT_EMAIL,
        role: UserRole.SUPPORT,
        password: null,
        isActive: false,
      }),
    );
  });

  it('uses the account another server made at the same time', async () => {
    const save = jest.fn().mockRejectedValue(new Error('duplicate key'));
    const service = new SupportAccountService(
      repo([null, { id: 'raced' }], save) as never,
    );
    await expect(service.id()).resolves.toBe('raced');
  });

  it('tries again later after a failure', async () => {
    const save = jest.fn().mockRejectedValue(new Error('db down'));
    const r = repo([null, null, { id: 'back' }], save);
    const service = new SupportAccountService(r as never);
    await expect(service.id()).rejects.toThrow('db down');
    await expect(service.id()).resolves.toBe('back');
  });

  it('knows its own id', async () => {
    const service = new SupportAccountService(
      repo([{ id: 'support' }], jest.fn()) as never,
    );
    await expect(service.isSupport('support')).resolves.toBe(true);
    await expect(service.isSupport('someone')).resolves.toBe(false);
    await expect(service.isSupport(null)).resolves.toBe(false);
  });
});
