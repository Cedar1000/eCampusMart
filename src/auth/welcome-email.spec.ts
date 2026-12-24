import { AuthService } from './auth.service';

jest.mock('utils/sendEmail', () =>
  jest.requireActual<object>('src/emails/send-email.mock'),
);
import sendEmail from 'utils/sendEmail';

// Lets every user through: these specs aren't about suspensions
const allowAll = {
  assertCanUse: () => Promise.resolve(),
  assertCanUseById: () => Promise.resolve(),
} as never;

jest.mock('utils/signToken', () => ({
  signToken: () => ({ token: 't', refreshToken: 'r' }),
}));

// verifyOtp is both the sign-up check and the password-reset check: only the
// first verification of an account sends the welcome email
describe('welcome email on sign-up', () => {
  let user: Record<string, unknown>;
  let service: AuthService;

  const matches = (where: Record<string, unknown>) =>
    Object.entries(where).every(([k, v]) => user[k] === v);

  const flush = () => new Promise((r) => setImmediate(r));
  const sent = () =>
    (sendEmail as unknown as jest.Mock).mock.calls.map(
      ([email]: [{ to: string; subject: string; text: string }]) => email,
    );

  beforeEach(() => {
    (sendEmail as unknown as jest.Mock).mockClear();
    user = {
      id: 'u1',
      email: 'ada@b.com',
      firstName: 'Ada',
      emailVerified: false,
      otp: 42137,
      otpExpiration: new Date(Date.now() + 60_000),
      tokenVersion: 0,
    };

    const userRepo = {
      findOne: jest.fn(({ where }: { where: Record<string, unknown> }) =>
        matches(where) ? { ...user } : null,
      ),
      update: jest.fn(
        (where: Record<string, unknown>, changes: Record<string, unknown>) => {
          if (!matches(where)) return { affected: 0 };
          Object.assign(user, changes);
          return { affected: 1 };
        },
      ),
      createQueryBuilder: () => {
        const qb = {
          update: () => qb,
          set: () => qb,
          where: () => qb,
          execute: () => ({ affected: 1 }),
        };
        return qb;
      },
    };

    const unused = {} as never;
    service = new AuthService(
      userRepo as never,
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
  });

  it('welcomes the user when sign-up verifies their email', async () => {
    await service.verifyOtp('042137', 'ada@b.com');
    await flush();

    expect(user.emailVerified).toBe(true);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toEqual(
      expect.objectContaining({
        to: 'ada@b.com',
        subject: 'Welcome to EcampusMart',
      }),
    );
    expect(sent()[0].text).toContain('Hi Ada');
    expect(sent()[0].text).toContain('Get started in 3 steps');
  });

  it("doesn't welcome a verified user again on password reset", async () => {
    user.emailVerified = true;

    await service.verifyOtp(42137, 'ada@b.com');
    await flush();

    expect(sent()).toHaveLength(0);
  });

  it('still verifies when the welcome email fails to send', async () => {
    (sendEmail as unknown as jest.Mock).mockImplementationOnce(() => {
      throw new Error('SMTP down');
    });
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});

    await expect(service.verifyOtp('042137', 'ada@b.com')).resolves.toEqual(
      expect.objectContaining({ status: 'success' }),
    );
    await flush();

    expect(log).toHaveBeenCalledWith('Welcome email failed', expect.any(Error));
    log.mockRestore();
  });
});
