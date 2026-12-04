import * as jsonwebtoken from 'jsonwebtoken';
import type { Socket } from 'socket.io';

import { tokenVersionOf } from 'utils/signToken';

// jsonwebtoken ships without types here; verify throws on a bad or expired token
const jwt = jsonwebtoken as unknown as {
  verify: (token: string, secret: string) => unknown;
};

// The user a socket connects as, from the access token the REST API uses:
// io(url, { auth: { token } }), or an `Authorization: Bearer …` header.
// Null without a valid token: a `userid` header alone is never trusted, since
// anyone who knows a user's id couldconnethen connect as them. The gateway also
// checks the user still exists, as the REST middleware does
export const socketUserId = (
  handshake: Pick<Socket['handshake'], 'auth' | 'headers'>,
): string | null => socketSession(handshake)?.id ?? null;

// The user and the token's version, which the gateway checks against the
// user's current one so a logged-out token can't connect
export const socketSession = (
  handshake: Pick<Socket['handshake'], 'auth' | 'headers'>,
): { id: string; version: number } | null => {
  const token = bearerToken(handshake);

  if (!token) return null;

  try {
    const decoded = jwt.verify(token, `${process.env.JWT_SECRET}`);
    if (!decoded || typeof decoded !== 'object') return null;

    const { id } = decoded as { id?: unknown };
    if (typeof id !== 'string' || !id) return null;

    return { id, version: tokenVersionOf(decoded) };
  } catch {
    // Expired or forged
    return null;
  }
};

const bearerToken = ({
  auth,
  headers,
}: Pick<Socket['handshake'], 'auth' | 'headers'>) => {
  const fromAuth = (auth as { token?: unknown } | undefined)?.token;
  if (typeof fromAuth === 'string' && fromAuth) {
    return fromAuth.replace(/^Bearer\s+/i, '');
  }

  const header = headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length).trim() || null;
  }

  return null;
};
