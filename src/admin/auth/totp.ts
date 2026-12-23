import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'crypto';

// Authenticator-app codes (RFC 6238: SHA-1, 6 digits, 30-second steps), the
// kind Google Authenticator, 1Password and Authy read from a QR code

const STEP_SECONDS = 30;
const DIGITS = 6;
// Accept the step before and after too, for a phone clock that's a little off
const DRIFT_STEPS = 1;
const ISSUER = 'eCampusMart Admin';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export const toBase32 = (bytes: Buffer) => {
  let bits = 0;
  let value = 0;
  let out = '';

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];

  return out;
};

export const fromBase32 = (text: string) => {
  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (const char of text.replace(/=+$/, '').toUpperCase()) {
    const index = BASE32.indexOf(char);
    if (index === -1) throw new Error('Invalid base32');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }

  return Buffer.from(out);
};

// 160 bits, as RFC 4226 recommends
export const generateTotpSecret = () => toBase32(randomBytes(20));

export const totpStep = (now = Date.now()) =>
  Math.floor(now / 1000 / STEP_SECONDS);

export const totpCode = (secret: string, step: number) => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));

  const hmac = createHmac('sha1', fromBase32(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 15;
  const binary = hmac.readUInt32BE(offset) & 0x7fffffff;

  return String(binary % 10 ** DIGITS).padStart(DIGITS, '0');
};

// The step the code matches, or null. Steps at or before `lastStep` are refused,
// so a code that was already used (or an older one) can't be replayed
export const matchTotp = (
  secret: string,
  code: string,
  lastStep: number | null,
  now = Date.now(),
) => {
  const current = totpStep(now);

  for (
    let step = current - DRIFT_STEPS;
    step <= current + DRIFT_STEPS;
    step++
  ) {
    if (lastStep !== null && step <= lastStep) continue;

    const expected = Buffer.from(totpCode(secret, step));
    const given = Buffer.from(code);
    if (given.length === expected.length && timingSafeEqual(given, expected)) {
      return step;
    }
  }

  return null;
};

export const otpauthUri = (email: string, secret: string) => {
  const label = encodeURIComponent(`${ISSUER}:${email}`);
  const issuer = encodeURIComponent(ISSUER);

  return `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
};

// Secrets are stored encrypted (AES-256-GCM) with ADMIN_TOTP_KEY, so a copy of
// the database alone can't produce codes. Changing the key means every staff
// member has to enrol again
// A server setup problem with ADMIN_TOTP_KEY, not something the staff member
// did: the key is missing, or isn't the one a stored secret was encrypted with
export class TotpKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TotpKeyError';
  }
}

// What's wrong with ADMIN_TOTP_KEY, or null if it's usable
export const totpKeyProblem = (value = process.env.ADMIN_TOTP_KEY) =>
  (value ?? '').length < 32
    ? 'ADMIN_TOTP_KEY must be set (at least 32 characters)'
    : null;

const key = () => {
  const problem = totpKeyProblem();
  if (problem) throw new TotpKeyError(problem);

  return createHash('sha256')
    .update(`admin-totp:${process.env.ADMIN_TOTP_KEY}`)
    .digest();
};

// "v1.<iv>.<tag>.<ciphertext>", all base64url
export const encryptTotpSecret = (secret: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);

  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    data.toString('base64url'),
  ].join('.');
};

export const decryptTotpSecret = (stored: string) => {
  const [version, iv, tag, data] = stored.split('.');
  if (version !== 'v1') throw new Error('Unknown TOTP secret version');

  const decipher = createDecipheriv(
    'aes-256-gcm',
    key(),
    Buffer.from(iv, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));

  try {
    return Buffer.concat([
      decipher.update(Buffer.from(data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    // GCM's check failed: the secret was encrypted with another key
    throw new TotpKeyError(
      "ADMIN_TOTP_KEY isn't the key this two-factor secret was encrypted with. It changed since the staff member enrolled",
    );
  }
};
