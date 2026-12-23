import * as untypedJwt from 'jsonwebtoken';

type Claims = Record<string, unknown>;

// jsonwebtoken has no types installed here: just the parts used below
const jwt = untypedJwt as unknown as {
  sign(
    payload: object,
    secret: string,
    options: { algorithm: 'HS256'; audience: string; expiresIn: number },
  ): string;
  verify(
    token: string,
    secret: string,
    options: { algorithms: ['HS256']; audience: string },
  ): string | Claims;
  TokenExpiredError: new (...args: unknown[]) => Error;
};

// Staff tokens are signed with their own secret (ADMIN_JWT_SECRET) and audience,
// so an app user's token, signed with JWT_SECRET, never passes as a staff one,
// and a challenge can't be used as an access token

export const SESSION_MS = 8 * 60 * 60 * 1000;
export const CHALLENGE_MS = 5 * 60 * 1000;

const AUDIENCE = 'ecampusmart-admin';

export type ChallengeStep = 'verify_totp' | 'enrol_totp';

// What's wrong with ADMIN_JWT_SECRET, or null if it's usable
export const adminJwtSecretProblem = (
  value = process.env.ADMIN_JWT_SECRET,
  appSecret = process.env.JWT_SECRET,
) => {
  if ((value ?? '').length < 32) {
    return 'ADMIN_JWT_SECRET must be set (at least 32 characters)';
  }
  if (value === appSecret)
    return 'ADMIN_JWT_SECRET must differ from JWT_SECRET';
  return null;
};

const secret = () => {
  const problem = adminJwtSecretProblem();
  if (problem) throw new Error(problem);

  return process.env.ADMIN_JWT_SECRET as string;
};

const sign = (payload: object, expiresAt: Date) =>
  jwt.sign(payload, secret(), {
    algorithm: 'HS256',
    audience: AUDIENCE,
    expiresIn: Math.floor((expiresAt.getTime() - Date.now()) / 1000),
  });

// Null for anything not signed by us, expired, or of another type
const verify = (token: string, typ: string) => {
  try {
    const decoded = jwt.verify(token, secret(), {
      algorithms: ['HS256'],
      audience: AUDIENCE,
    });

    return typeof decoded === 'object' && decoded.typ === typ ? decoded : null;
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) return 'expired' as const;
    return null;
  }
};

export const signChallenge = (staffId: string, step: ChallengeStep) => {
  const expiresAt = new Date(Date.now() + CHALLENGE_MS);

  return {
    challengeToken: sign(
      { sub: staffId, typ: 'staff-challenge', step },
      expiresAt,
    ),
    nextStep: step,
    expiresAt,
  };
};

export const verifyChallenge = (token: string) => {
  const decoded = verify(token, 'staff-challenge');
  if (!decoded || decoded === 'expired') return null;

  const { sub, step } = decoded;
  if (typeof sub !== 'string') return null;
  if (step !== 'verify_totp' && step !== 'enrol_totp') return null;

  return { staffId: sub, step };
};

export const signAccessToken = (
  staffId: string,
  sessionId: string,
  expiresAt: Date,
) => sign({ sub: staffId, sid: sessionId, typ: 'staff' }, expiresAt);

export const verifyAccessToken = (token: string) => {
  const decoded = verify(token, 'staff');
  if (decoded === 'expired') return 'expired' as const;
  if (!decoded) return null;

  const { sub, sid } = decoded;
  if (typeof sub !== 'string' || typeof sid !== 'string') return null;

  return { staffId: sub, sessionId: sid };
};
