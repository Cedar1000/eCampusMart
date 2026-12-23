import { signToken } from 'utils/signToken';
import {
  adminJwtSecretProblem,
  signAccessToken,
  signChallenge,
  verifyAccessToken,
  verifyChallenge,
} from './staff-tokens';

describe('staff tokens', () => {
  const inAnHour = () => new Date(Date.now() + 60 * 60 * 1000);

  beforeEach(() => {
    process.env.ADMIN_JWT_SECRET = 'a'.repeat(32);
    process.env.JWT_SECRET = 'u'.repeat(32);
    process.env.JWT_REFRESH_SECRET = 'r'.repeat(32);
    process.env.JWT_EXPIRES_IN = '1h';
    process.env.JWT_REFRESH_EXPIRES_IN = '1d';
  });

  it('round-trips an access token', () => {
    const token = signAccessToken('staff-1', 'session-1', inAnHour());

    expect(verifyAccessToken(token)).toEqual({
      staffId: 'staff-1',
      sessionId: 'session-1',
    });
  });

  it('round-trips a challenge', () => {
    const { challengeToken, nextStep } = signChallenge('staff-1', 'enrol_totp');

    expect(nextStep).toBe('enrol_totp');
    expect(verifyChallenge(challengeToken)).toEqual({
      staffId: 'staff-1',
      step: 'enrol_totp',
    });
  });

  it("refuses an app user's token", () => {
    const { token } = signToken('user-1');

    expect(verifyAccessToken(token)).toBeNull();
    expect(verifyChallenge(token)).toBeNull();
  });

  it('refuses a challenge as an access token, and the other way round', () => {
    const { challengeToken } = signChallenge('staff-1', 'verify_totp');
    const access = signAccessToken('staff-1', 'session-1', inAnHour());

    expect(verifyAccessToken(challengeToken)).toBeNull();
    expect(verifyChallenge(access)).toBeNull();
  });

  it('reports an expired access token', () => {
    jest.useFakeTimers({ now: Date.now() });
    const token = signAccessToken('staff-1', 'session-1', inAnHour());
    jest.setSystemTime(Date.now() + 2 * 60 * 60 * 1000);

    expect(verifyAccessToken(token)).toBe('expired');
    jest.useRealTimers();
  });

  it('refuses a tampered token', () => {
    const token = signAccessToken('staff-1', 'session-1', inAnHour());

    expect(verifyAccessToken(`${token}x`)).toBeNull();
  });

  it('will not run with the user secret or a short one', () => {
    process.env.ADMIN_JWT_SECRET = process.env.JWT_SECRET;
    expect(() => signChallenge('staff-1', 'verify_totp')).toThrow(
      /must differ/,
    );

    process.env.ADMIN_JWT_SECRET = 'short';
    expect(() => signChallenge('staff-1', 'verify_totp')).toThrow(
      /at least 32/,
    );
  });

  it('names a missing, short or reused ADMIN_JWT_SECRET', () => {
    expect(adminJwtSecretProblem('', 'app')).toMatch(/must be set/);
    expect(adminJwtSecretProblem('short', 'app')).toMatch(/at least 32/);
    const same = 's'.repeat(40);
    expect(adminJwtSecretProblem(same, same)).toMatch(
      /must differ from JWT_SECRET/,
    );
    expect(adminJwtSecretProblem('a'.repeat(40), 'b'.repeat(40))).toBeNull();
  });
});
