import { BlockList, isIP } from 'node:net';

// Network rules for the admin back office: which browser origins may call
// /admin/*, which IP addresses may reach it, and which proxies to trust for
// the client's address. All three are configuration, so they change without
// a release, only a restart.

export const DEFAULT_ADMIN_ORIGINS = 'https://ecampusmart-admin.pages.dev';

// Only /admin and /admin/... are admin routes; /administrator is not
export const isAdminPath = (url: string | undefined): boolean => {
  const path = (url ?? '').split('?')[0];
  return path === '/admin' || path.startsWith('/admin/');
};

const splitList = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "https://ecampusmart-admin.pages.dev" matches that origin only.
// "https://*.ecampusmart-admin.pages.dev" matches one subdomain label in front
// of it, such as a Pages preview build, and not the bare domain.
export const parseAdminOrigins = (
  value: string | undefined = DEFAULT_ADMIN_ORIGINS,
): RegExp[] =>
  splitList(value).map((entry) => {
    const match = /^(https?):\/\/(\*\.)?([a-z0-9.-]+)(:\d+)?$/i.exec(entry);
    if (!match) {
      throw new Error(
        `ADMIN_CORS_ORIGINS: "${entry}" is not an origin such as https://example.com or https://*.example.com`,
      );
    }
    const [, scheme, wildcard, host, port = ''] = match;
    const label = wildcard ? '[a-z0-9-]+\\.' : '';
    return new RegExp(
      `^${scheme}://${label}${escapeRegExp(host)}${escapeRegExp(port)}$`,
      'i',
    );
  });

export const originAllowed = (
  origin: string | undefined,
  patterns: RegExp[],
): boolean => !!origin && patterns.some((pattern) => pattern.test(origin));

// Express shows IPv4 clients on a dual-stack socket as ::ffff:1.2.3.4
export const normaliseIp = (ip: string | undefined): string | null => {
  if (!ip) return null;
  const plain = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return isIP(plain) ? plain : null;
};

export interface IpAllowlist {
  allows(ip: string | undefined): boolean;
  size: number;
}

// Comma-separated addresses and CIDR ranges, IPv4 or IPv6:
// "102.89.1.10, 41.58.0.0/16, 2c0f:f5c0::/32". Empty means the check is off,
// and null is returned. A bad entry throws, so a typo stops the server from
// starting instead of quietly letting everyone in or locking everyone out.
export const parseIpAllowlist = (
  value: string | undefined,
): IpAllowlist | null => {
  const entries = splitList(value);
  if (entries.length === 0) return null;

  const list = new BlockList();
  for (const entry of entries) {
    const [address, prefixText, extra] = entry.split('/');
    const family = isIP(address);
    const prefix = prefixText === undefined ? null : Number(prefixText);
    const maxPrefix = family === 6 ? 128 : 32;
    if (
      !family ||
      extra !== undefined ||
      (prefix !== null &&
        (!/^\d+$/.test(prefixText) || prefix < 0 || prefix > maxPrefix))
    ) {
      throw new Error(
        `ADMIN_IP_ALLOWLIST: "${entry}" is not an IP address or CIDR range`,
      );
    }
    const type = family === 6 ? 'ipv6' : 'ipv4';
    if (prefix === null) list.addAddress(address, type);
    else list.addSubnet(address, prefix, type);
  }

  return {
    size: entries.length,
    allows(ip) {
      const address = normaliseIp(ip);
      if (!address) return false;
      return list.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
    },
  };
};

// Express's "trust proxy" setting, from TRUST_PROXY. Behind a load balancer
// or CDN, request.ip is the proxy's address unless this is set, so the IP
// allowlist would see the proxy, not the staff member.
// - unset or "false": trust no proxy (request.ip is the socket address)
// - a number, such as "1": trust that many proxies in front of the app
// - addresses or ranges, such as "loopback, 10.0.0.0/8": trust those proxies
// "true" (trust every proxy) is refused: anyone could then set their own
// X-Forwarded-For and pass the allowlist.
export const parseTrustProxy = (
  value: string | undefined,
): boolean | number | string[] => {
  const text = (value ?? '').trim();
  if (!text || text.toLowerCase() === 'false') return false;
  if (text.toLowerCase() === 'true') {
    throw new Error(
      'TRUST_PROXY=true would let any client choose its own IP. Set the number of proxies, such as 1, or their addresses',
    );
  }
  if (/^\d+$/.test(text)) return Number(text);
  return splitList(text);
};
