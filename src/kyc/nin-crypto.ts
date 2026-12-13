import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from 'crypto';

// The NIN is kept encrypted with AES-256-GCM, and found by an HMAC of it, both
// keyed by KYC_ENCRYPTION_KEY. Changing that key makes stored NINs unreadable
export const ninKeyIsSet = () =>
  (process.env.KYC_ENCRYPTION_KEY ?? '').length >= 32;

const secret = () => {
  if (!ninKeyIsSet()) {
    throw new Error('KYC_ENCRYPTION_KEY must be set (at least 32 characters)');
  }

  return process.env.KYC_ENCRYPTION_KEY as string;
};

const derive = (purpose: string) =>
  createHash('sha256').update(`${purpose}:${secret()}`).digest();

// "v1.<iv>.<tag>.<ciphertext>", all base64url
export const encryptNin = (nin: string) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', derive('nin-enc'), iv);
  const data = Buffer.concat([cipher.update(nin, 'utf8'), cipher.final()]);

  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    data.toString('base64url'),
  ].join('.');
};

export const decryptNin = (stored: string) => {
  const [version, iv, tag, data] = stored.split('.');

  if (version !== 'v1') throw new Error('Unknown NIN encryption version');

  const decipher = createDecipheriv(
    'aes-256-gcm',
    derive('nin-enc'),
    Buffer.from(iv, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));

  return Buffer.concat([
    decipher.update(Buffer.from(data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
};

export const hashNin = (nin: string) =>
  createHmac('sha256', derive('nin-hash')).update(nin).digest('hex');
