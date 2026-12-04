import { ConflictException, ValidationPipe } from '@nestjs/common';

import { SignUpDto } from './dto/signup.dto';
import { DuplicateEmailGuard } from './guards/duplicate-email.guard';
import { normalizeEmail } from './normalize-email';

const body = {
  firstName: 'Ada',
  lastName: 'Obi',
  email: '  Ada.Obi@Example.COM ',
  phoneNumber: '8012345678',
  countryCode: '+234',
};

describe('normalizeEmail', () => {
  it('trims and lowercases', () => {
    expect(normalizeEmail('  Ada@Example.COM ')).toBe('ada@example.com');
  });

  it('leaves anything that is not a string alone', () => {
    expect(normalizeEmail(undefined)).toBeUndefined();
    expect(normalizeEmail(5)).toBe(5);
  });
});

describe('signup body', () => {
  // The same two pipes the signup route runs: the global one, then its own
  const pipes = [
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
    new ValidationPipe(),
  ];

  const validate = async (value: object) => {
    let result: unknown = value;
    for (const pipe of pipes) {
      result = await pipe.transform(result, {
        type: 'body',
        metatype: SignUpDto,
      });
    }
    return result as SignUpDto;
  };

  it('saves the email in lowercase, without spaces', async () => {
    await expect(validate(body)).resolves.toMatchObject({
      email: 'ada.obi@example.com',
    });
  });

  it('still refuses something that is not an email', async () => {
    await expect(
      validate({ ...body, email: 'Not An Email' }),
    ).rejects.toThrow();
  });
});

describe('DuplicateEmailGuard', () => {
  const run = async (existing: object | null) => {
    const users = { findOne: jest.fn(() => existing) };
    const auth = { removeUnverifiedAccounts: jest.fn() };
    const guard = new DuplicateEmailGuard(users as never, auth as never);
    const context = {
      switchToHttp: () => ({ getRequest: () => ({ body }) }),
    };

    const result = await guard.canActivate(context as never);
    return { result, users, auth };
  };

  it('looks the email up in lowercase', async () => {
    const { users, auth } = await run(null);

    expect(users.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: [
          { email: 'ada.obi@example.com' },
          { phoneNumber: body.phoneNumber, countryCode: body.countryCode },
        ],
      }),
    );
    expect(auth.removeUnverifiedAccounts).toHaveBeenCalledWith(
      'ada.obi@example.com',
      body.phoneNumber,
      body.countryCode,
    );
  });

  it('refuses an email that differs from an account’s only in capitals', async () => {
    await expect(
      run({ id: 'u-1', email: 'ada.obi@example.com', phoneNumber: '1' }),
    ).rejects.toThrow(new ConflictException('Email is already exists!'));
  });
});
