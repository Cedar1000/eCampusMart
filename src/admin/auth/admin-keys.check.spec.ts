import { InternalServerErrorException, Logger } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { StaffSession } from '../entities/staff-session.entity';
import { Staff, StaffStatus } from '../entities/staff.entity';
import { AdminAuthService } from './admin-auth.service';
import { AdminKeysCheck } from './admin-keys.check';
import { signChallenge } from './staff-tokens';
import { encryptTotpSecret, generateTotpSecret } from './totp';

const KEY_A = 'a'.repeat(32);
const KEY_B = 'b'.repeat(32);

// The staff query builder, returning `rows` from getMany and `one` from getOne
const queryBuilder = (rows: Partial<Staff>[], one?: Partial<Staff>) => {
  const builder = {
    select: () => builder,
    addSelect: () => builder,
    where: () => builder,
    getMany: () => Promise.resolve(rows),
    getOne: () => Promise.resolve(one ?? null),
  };
  return builder;
};

describe('admin sign-in key checks', () => {
  let errors: jest.SpyInstance;

  beforeEach(() => {
    process.env.ADMIN_JWT_SECRET = 'j'.repeat(40);
    process.env.JWT_SECRET = 'app-secret';
    process.env.ADMIN_TOTP_KEY = KEY_A;
    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => errors.mockRestore());

  const checkWith = (rows: Partial<Staff>[]) =>
    new AdminKeysCheck({
      createQueryBuilder: () => queryBuilder(rows),
    } as unknown as Repository<Staff>);

  it('logs nothing when the keys are set and every secret decrypts', async () => {
    await checkWith([
      { id: 's1', totpSecret: encryptTotpSecret(generateTotpSecret()) },
    ]).check();
    expect(errors).not.toHaveBeenCalled();
  });

  it('names missing keys at startup', async () => {
    delete process.env.ADMIN_TOTP_KEY;
    delete process.env.ADMIN_JWT_SECRET;
    await checkWith([]).onApplicationBootstrap();
    const logged = errors.mock.calls.map(([message]) => String(message));
    expect(logged).toEqual([
      expect.stringMatching(/ADMIN_JWT_SECRET must be set.*can't sign in/),
      expect.stringMatching(/ADMIN_TOTP_KEY must be set.*can't sign in/),
    ]);
  });

  it('says which staff the current key can no longer read', async () => {
    const rows = [
      { id: 'old-1', totpSecret: encryptTotpSecret(generateTotpSecret()) },
      { id: 'old-2', totpSecret: encryptTotpSecret(generateTotpSecret()) },
    ];
    process.env.ADMIN_TOTP_KEY = KEY_B;
    rows.push({
      id: 'new',
      totpSecret: encryptTotpSecret(generateTotpSecret()),
    });

    await checkWith(rows).check();

    expect(errors).toHaveBeenCalledTimes(1);
    const [message] = errors.mock.calls[0] as [string];
    expect(message).toContain('2 of 3 enrolled staff');
    expect(message).toContain('old-1, old-2');
    expect(message).not.toContain('new');
  });

  it("answers verify with a 500 that says it's the server, and logs why", async () => {
    const staff = {
      id: 'staff-1',
      status: StaffStatus.ACTIVE,
      twoFactorEnrolled: true,
      totpSecret: encryptTotpSecret(generateTotpSecret()),
      lastTotpStep: null,
      lockedUntil: null,
    };
    process.env.ADMIN_TOTP_KEY = KEY_B;
    const service = new AdminAuthService(
      {
        createQueryBuilder: () => queryBuilder([], staff),
      } as unknown as Repository<Staff>,
      {} as Repository<StaffSession>,
    );
    const { challengeToken } = signChallenge(staff.id, 'verify_totp');

    const attempt = service.verify(challengeToken, '123456', {});
    await expect(attempt).rejects.toBeInstanceOf(InternalServerErrorException);
    await expect(service.verify(challengeToken, '123456', {})).rejects.toThrow(
      "Two-factor sign-in isn't set up correctly on the server",
    );
    expect(String((errors.mock.calls[0] as unknown[])[0])).toMatch(
      /staff staff-1: ADMIN_TOTP_KEY isn't the key/,
    );
  });
});
