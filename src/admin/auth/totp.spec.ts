import {
  decryptTotpSecret,
  encryptTotpSecret,
  fromBase32,
  generateTotpSecret,
  matchTotp,
  otpauthUri,
  toBase32,
  totpCode,
  TotpKeyError,
  totpKeyProblem,
  totpStep,
} from './totp';

// RFC 6238 appendix B, SHA-1: the secret is the ASCII "12345678901234567890"
const RFC_SECRET = toBase32(Buffer.from('12345678901234567890'));

describe('totp', () => {
  beforeEach(() => {
    process.env.ADMIN_TOTP_KEY = 'k'.repeat(32);
  });

  it.each([
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
  ])('matches the RFC 6238 code at %i seconds', (seconds, code) => {
    expect(totpCode(RFC_SECRET, totpStep(seconds * 1000))).toBe(code);
  });

  it('round-trips base32', () => {
    const bytes = Buffer.from([0, 1, 2, 250, 251, 255, 7]);
    expect(fromBase32(toBase32(bytes))).toEqual(bytes);
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('makes 160-bit secrets', () => {
    expect(fromBase32(generateTotpSecret())).toHaveLength(20);
  });

  describe('matchTotp', () => {
    const now = 1111111109 * 1000;
    const step = totpStep(now);

    it('accepts the current code and the steps either side', () => {
      expect(matchTotp(RFC_SECRET, '081804', null, now)).toBe(step);
      expect(
        matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), null, now),
      ).toBe(step - 1);
      expect(
        matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), null, now),
      ).toBe(step + 1);
    });

    it('refuses codes from further away', () => {
      expect(
        matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 2), null, now),
      ).toBeNull();
    });

    it('refuses a code that was already used, or an older one', () => {
      expect(matchTotp(RFC_SECRET, '081804', step, now)).toBeNull();
      expect(
        matchTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), step, now),
      ).toBeNull();
    });

    it('refuses a wrong code', () => {
      expect(matchTotp(RFC_SECRET, '000000', null, now)).toBeNull();
      expect(matchTotp(RFC_SECRET, '08180', null, now)).toBeNull();
    });
  });

  it('builds an otpauth URI for authenticator apps', () => {
    expect(otpauthUri('ada@ecampusmart.com', 'JBSWY3DPEHPK3PXP')).toBe(
      'otpauth://totp/eCampusMart%20Admin%3Aada%40ecampusmart.com?secret=JBSWY3DPEHPK3PXP&issuer=eCampusMart%20Admin&algorithm=SHA1&digits=6&period=30',
    );
  });

  describe('secret encryption', () => {
    it('round-trips and differs each time', () => {
      const a = encryptTotpSecret('JBSWY3DPEHPK3PXP');
      const b = encryptTotpSecret('JBSWY3DPEHPK3PXP');

      expect(a).not.toBe(b);
      expect(a).not.toContain('JBSWY3DPEHPK3PXP');
      expect(decryptTotpSecret(a)).toBe('JBSWY3DPEHPK3PXP');
    });

    it('fails with another key', () => {
      const stored = encryptTotpSecret('JBSWY3DPEHPK3PXP');
      process.env.ADMIN_TOTP_KEY = 'x'.repeat(32);

      expect(() => decryptTotpSecret(stored)).toThrow();
    });

    it('refuses to run without a long enough key', () => {
      process.env.ADMIN_TOTP_KEY = 'short';

      expect(() => encryptTotpSecret('JBSWY3DPEHPK3PXP')).toThrow(
        /ADMIN_TOTP_KEY/,
      );
    });
  });

  describe('ADMIN_TOTP_KEY problems', () => {
    it('names a missing or short key', () => {
      expect(totpKeyProblem('')).toMatch(/ADMIN_TOTP_KEY must be set/);
      expect(totpKeyProblem('short')).toMatch(/at least 32 characters/);
      expect(totpKeyProblem('k'.repeat(32))).toBeNull();
    });

    it('throws TotpKeyError when the key is missing', () => {
      delete process.env.ADMIN_TOTP_KEY;
      expect(() => encryptTotpSecret(generateTotpSecret())).toThrow(
        TotpKeyError,
      );
    });

    it('throws TotpKeyError, not a cipher error, when the key changed', () => {
      const stored = encryptTotpSecret(generateTotpSecret());
      process.env.ADMIN_TOTP_KEY = 'z'.repeat(32);
      expect(() => decryptTotpSecret(stored)).toThrow(TotpKeyError);
      expect(() => decryptTotpSecret(stored)).toThrow(
        /changed since the staff member enrolled/,
      );
    });
  });
});
