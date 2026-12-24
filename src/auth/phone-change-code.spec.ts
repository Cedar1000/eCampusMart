import { BadRequestException } from '@nestjs/common';

import { AuthService } from './auth.service';

// Lets every user through: these specs aren't about suspensions
const allowAll = {
  assertCanUse: () => Promise.resolve(),
  assertCanUseById: () => Promise.resolve(),
} as never;

describe('POST /auth/change-phone/verify', () => {
  it('returns 400, not 401, for a wrong code, and counts the attempt', async () => {
    const row = {
      id: 'user-1',
      pendingPhoneNumber: '8012345678',
      pendingCountryCode: '+234',
      phoneOtpHash: 'hash-of-the-real-code',
      phoneOtpExpiration: new Date(Date.now() + 60_000),
      phoneOtpAttempts: 0,
    };
    const builder = {
      addSelect: () => builder,
      where: () => builder,
      getOne: () => row,
    };
    const users = {
      createQueryBuilder: () => builder,
      increment: jest.fn(),
    };
    const unused = {} as never;
    const service = new AuthService(
      users as never,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      allowAll,
    );

    // A 401 would sign the user out of the app
    await expect(service.verifyPhoneChange('user-1', '000000')).rejects.toThrow(
      new BadRequestException('Invalid verification code'),
    );
    expect(users.increment).toHaveBeenCalledWith(
      { id: 'user-1' },
      'phoneOtpAttempts',
      1,
    );
  });
});
