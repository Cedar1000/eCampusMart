import { ForbiddenException } from '@nestjs/common';
import {
  GENERIC_BAN_MESSAGE,
  GENERIC_SUSPENSION_MESSAGE,
  isCurrent,
  restrictedError,
  SuspensionService,
} from './suspension.service';
import type { UserSuspension } from './user-suspension.entity';

const row = (fields: Partial<UserSuspension>) =>
  ({
    kind: 'suspension',
    messageToUser: null,
    until: null,
    liftedAt: null,
    ...fields,
  }) as UserSuspension;

describe('suspensions', () => {
  const now = new Date('2026-12-24T12:00:00Z');

  it('is current until lifted, or until its end passes', () => {
    expect(isCurrent(row({}), now)).toBe(true);
    expect(
      isCurrent(row({ until: new Date('2026-12-25T00:00:00Z') }), now),
    ).toBe(true);
    expect(
      isCurrent(row({ until: new Date('2026-12-24T11:00:00Z') }), now),
    ).toBe(false);
    expect(
      isCurrent(row({ liftedAt: new Date('2026-12-24T10:00:00Z') }), now),
    ).toBe(false);
  });

  it('gives the app 403 ACCOUNT_SUSPENDED with the message and end', () => {
    const until = new Date('2027-01-15T00:00:00Z');
    const error = restrictedError(
      row({ until, messageToUser: 'Paused while we review reports.' }),
    );
    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error.getResponse()).toEqual({
      statusCode: 403,
      message: 'Your account is suspended until 2027-01-15T00:00:00.000Z',
      error: 'Forbidden',
      code: 'ACCOUNT_SUSPENDED',
      suspension: {
        kind: 'suspension',
        messageToUser: 'Paused while we review reports.',
        until,
      },
    });
  });

  it('uses the generic messages when staff wrote none', () => {
    expect(restrictedError(row({})).getResponse()).toMatchObject({
      message: 'Your account is suspended',
      suspension: { messageToUser: GENERIC_SUSPENSION_MESSAGE, until: null },
    });
    expect(restrictedError(row({ kind: 'ban' })).getResponse()).toMatchObject({
      code: 'ACCOUNT_BANNED',
      message: 'Your account has been banned',
      suspension: { kind: 'ban', messageToUser: GENERIC_BAN_MESSAGE },
    });
  });

  it("doesn't look anything up for an active account", async () => {
    const find = jest.fn();
    const service = new SuspensionService({ manager: { find } } as never);
    await service.assertCanUse({ id: 'u1', accountStatus: 'active' });
    await service.assertCanUse({ id: 'u1', accountStatus: undefined });
    expect(find).not.toHaveBeenCalled();
  });
});
