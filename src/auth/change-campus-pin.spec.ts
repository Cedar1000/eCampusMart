import { BadRequestException, ValidationPipe } from '@nestjs/common';

import { AuthService } from './auth.service';
import { UpdateUserDto } from './dto/update-user.dto';

// Lets every user through: these specs aren't about suspensions
const allowAll = {
  assertCanUse: () => Promise.resolve(),
  assertCanUseById: () => Promise.resolve(),
} as never;

const USER = 'user-1';
const OLD_CAMPUS = '11111111-1111-4111-8111-111111111111';
const NEW_CAMPUS = '22222222-2222-4222-8222-222222222222';

describe('changing campus', () => {
  let row: Record<string, unknown>;
  let users: { findOne: jest.Mock; findOneBy: jest.Mock; save: jest.Mock };
  let listings: { update: jest.Mock };
  let wallet: { verifyTransactionPin: jest.Mock };
  let service: AuthService;

  beforeEach(() => {
    row = { id: USER, firstName: 'Ada', campusId: OLD_CAMPUS };
    users = {
      findOne: jest.fn(() => ({ id: USER, campusId: row.campusId })),
      findOneBy: jest.fn(() => ({ ...row })),
      save: jest.fn((saved: Record<string, unknown>) => {
        row = saved;
        return saved;
      }),
    };
    listings = { update: jest.fn() };
    wallet = { verifyTransactionPin: jest.fn() };

    service = new AuthService(
      users as never,
      listings as never,
      listings as never,
      listings as never,
      listings as never,
      wallet as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      allowAll,
    );
  });

  it('moves to another campus with the right PIN, without saving the PIN', async () => {
    await service.updateAuthUser(USER, { campusId: NEW_CAMPUS, pin: '1234' });

    expect(wallet.verifyTransactionPin).toHaveBeenCalledWith(USER, '1234');
    expect(row.campusId).toBe(NEW_CAMPUS);
    expect(row).not.toHaveProperty('pin');
    // The user's listings move with them
    expect(listings.update).toHaveBeenCalledTimes(4);
  });

  it('refuses another campus without a PIN, and changes nothing', async () => {
    await expect(
      service.updateAuthUser(USER, { campusId: NEW_CAMPUS }),
    ).rejects.toThrow(
      new BadRequestException(
        'Enter your transaction PIN to change your campus',
      ),
    );

    expect(users.save).not.toHaveBeenCalled();
    expect(listings.update).not.toHaveBeenCalled();
  });

  it('refuses a wrong PIN, and changes nothing', async () => {
    wallet.verifyTransactionPin.mockRejectedValue(
      new BadRequestException('Transaction PIN is incorrect'),
    );

    await expect(
      service.updateAuthUser(USER, { campusId: NEW_CAMPUS, pin: '9999' }),
    ).rejects.toThrow('Transaction PIN is incorrect');

    expect(row.campusId).toBe(OLD_CAMPUS);
    expect(listings.update).not.toHaveBeenCalled();
  });

  it('needs no PIN to set a first campus', async () => {
    row.campusId = null;

    await service.updateAuthUser(USER, { campusId: NEW_CAMPUS });

    expect(wallet.verifyTransactionPin).not.toHaveBeenCalled();
    expect(row.campusId).toBe(NEW_CAMPUS);
  });

  it('needs no PIN to send the current campus again', async () => {
    await service.updateAuthUser(USER, { campusId: OLD_CAMPUS, bio: 'Hi' });

    expect(wallet.verifyTransactionPin).not.toHaveBeenCalled();
    expect(row.bio).toBe('Hi');
  });

  it('needs no PIN for other edits, and ignores a PIN sent with them', async () => {
    await service.updateAuthUser(USER, { firstName: 'Adaeze', pin: '1234' });

    expect(wallet.verifyTransactionPin).not.toHaveBeenCalled();
    expect(row.firstName).toBe('Adaeze');
    expect(row).not.toHaveProperty('pin');
  });
});

describe('UpdateUserDto pin', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const validate = (body: object) =>
    pipe.transform(body, { type: 'body', metatype: UpdateUserDto });

  it('accepts 4 digits', async () => {
    await expect(
      validate({ campusId: NEW_CAMPUS, pin: '0123' }),
    ).resolves.toMatchObject({ pin: '0123' });
  });

  it.each(['123', '12345', 'abcd', 1234])('refuses %j', async (pin) => {
    await expect(validate({ campusId: NEW_CAMPUS, pin })).rejects.toThrow();
  });
});
