import { createHash, randomBytes } from 'node:crypto';

// The invite email's link to set a password. The token is random, only its
// SHA-256 is stored, so the database alone can't be used to accept an invite

export const INVITE_DAYS = 7;
export const MIN_PASSWORD_LENGTH = 12;

const DEFAULT_ADMIN_APP_URL = 'https://ecampusmart-admin.pages.dev';

export const hashInviteToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

export const newInvite = (now = Date.now()) => {
  const token = randomBytes(32).toString('base64url');
  return {
    token,
    tokenHash: hashInviteToken(token),
    expiresAt: new Date(now + INVITE_DAYS * 24 * 60 * 60 * 1000),
  };
};

// The admin web app's page that takes the token and the new password, and
// calls POST /admin/auth/set-password. ADMIN_APP_URL is the web app's address
export const inviteLink = (token: string) => {
  const base = (process.env.ADMIN_APP_URL || DEFAULT_ADMIN_APP_URL).replace(
    /\/+$/,
    '',
  );
  return `${base}/set-password?token=${encodeURIComponent(token)}`;
};
