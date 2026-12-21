import {
  isAdminPath,
  normaliseIp,
  originAllowed,
  parseAdminOrigins,
  parseIpAllowlist,
  parseTrustProxy,
} from './admin-network';

describe('admin network rules', () => {
  describe('isAdminPath', () => {
    it.each([
      ['/admin', true],
      ['/admin/auth/sign-in', true],
      ['/admin/me?x=1', true],
      ['/administrator', false],
      ['/auth/login/email', false],
      ['/', false],
      [undefined, false],
    ])('%s -> %s', (path, expected) => {
      expect(isAdminPath(path)).toBe(expected);
    });
  });

  describe('admin origins', () => {
    const patterns = parseAdminOrigins(
      'https://ecampusmart-admin.pages.dev, https://*.ecampusmart-admin.pages.dev, http://localhost:5173',
    );

    it.each([
      'https://ecampusmart-admin.pages.dev',
      'https://3f2a1b9c.ecampusmart-admin.pages.dev',
      'https://feature-x.ecampusmart-admin.pages.dev',
      'http://localhost:5173',
    ])('allows %s', (origin) => {
      expect(originAllowed(origin, patterns)).toBe(true);
    });

    it.each([
      'https://evil.pages.dev',
      'https://ecampusmart-admin.pages.dev.evil.com',
      'https://evilecampusmart-admin.pages.dev',
      'https://a.b.ecampusmart-admin.pages.dev',
      'http://ecampusmart-admin.pages.dev',
      'http://localhost:3000',
      'null',
      undefined,
    ])('refuses %s', (origin) => {
      expect(originAllowed(origin, patterns)).toBe(false);
    });

    it('defaults to the production web app only', () => {
      const defaults = parseAdminOrigins();
      expect(
        originAllowed('https://ecampusmart-admin.pages.dev', defaults),
      ).toBe(true);
      expect(
        originAllowed('https://pr-1.ecampusmart-admin.pages.dev', defaults),
      ).toBe(false);
    });

    it.each([
      '*',
      'https://*',
      'ecampusmart-admin.pages.dev',
      'https://a.com/path',
    ])('refuses the setting %s', (entry) => {
      expect(() => parseAdminOrigins(entry)).toThrow(/ADMIN_CORS_ORIGINS/);
    });
  });

  describe('IP allowlist', () => {
    it('is off when empty', () => {
      expect(parseIpAllowlist(undefined)).toBeNull();
      expect(parseIpAllowlist(' , ')).toBeNull();
    });

    const list = parseIpAllowlist('102.89.1.10, 41.58.0.0/16, 2c0f:f5c0::/32')!;

    it.each([
      '102.89.1.10',
      '::ffff:102.89.1.10',
      '41.58.200.7',
      '2c0f:f5c0:1::9',
    ])('allows %s', (ip) => {
      expect(list.allows(ip)).toBe(true);
    });

    it.each(['102.89.1.11', '41.59.0.1', '2c0f:f5c1::1', '', undefined, 'abc'])(
      'refuses %s',
      (ip) => {
        expect(list.allows(ip)).toBe(false);
      },
    );

    it.each([
      '1.2.3',
      '1.2.3.4/33',
      '1.2.3.4/x',
      '::1/129',
      '1.2.3.4/8/1',
      'office',
    ])('refuses the setting %s', (entry) => {
      expect(() => parseIpAllowlist(entry)).toThrow(/ADMIN_IP_ALLOWLIST/);
    });

    it('counts its entries', () => {
      expect(list.size).toBe(3);
    });
  });

  it('normalises IPv4-mapped addresses', () => {
    expect(normaliseIp('::ffff:10.0.0.1')).toBe('10.0.0.1');
    expect(normaliseIp('::1')).toBe('::1');
    expect(normaliseIp('nope')).toBeNull();
  });

  describe('TRUST_PROXY', () => {
    it.each([
      [undefined, false],
      ['', false],
      ['false', false],
      ['1', 1],
      ['loopback, 10.0.0.0/8', ['loopback', '10.0.0.0/8']],
    ])('%s -> %p', (value, expected) => {
      expect(parseTrustProxy(value)).toEqual(expected);
    });

    it('refuses true, which would let any client choose its IP', () => {
      expect(() => parseTrustProxy('true')).toThrow(/TRUST_PROXY/);
    });
  });
});
