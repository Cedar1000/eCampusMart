/* eslint-disable @typescript-eslint/prefer-promise-reject-errors */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */
import * as jwt from 'jsonwebtoken';

// `v` is the user's tokenVersion when the token was made: once they log out it
// no longer matches, and the token is refused. Tokens from before it was added
// have none, which counts as 0
export const tokenVersionOf = (decoded: { v?: unknown }) =>
  typeof decoded.v === 'number' ? decoded.v : 0;

// jsonwebtoken has no types here, hence the casts
const signAccessToken = (id: string, version: number): string =>
  jwt.sign({ id, v: version }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN,
  }) as string;

const signToken = (
  id: string,
  version = 0,
): { token: string; refreshToken: string } => {
  const accessToken = signAccessToken(id, version);

  const refreshToken = jwt.sign(
    { id, v: version },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: process.env.JWT_REFRESH_EXPIRES_IN },
  ) as string;

  return { token: accessToken, refreshToken };
};

const verifyRefreshToken = (
  refreshToken: string,
): Promise<{ id: string; v?: unknown }> => {
  return new Promise((resolve, reject) => {
    jwt.verify(
      refreshToken,
      process.env.JWT_REFRESH_SECRET,
      (err: any, decoded: any) => {
        if (err) {
          reject(err);
        } else {
          resolve(decoded as { id: string; v?: unknown });
        }
      },
    );
  });
};

// The new access token keeps the refresh token's version, so refreshing can't
// bring back a session that was logged out
const refreshAccessToken = async (refreshToken: string) => {
  try {
    const decoded = await verifyRefreshToken(refreshToken);
    const version = tokenVersionOf(decoded);

    return {
      token: signAccessToken(decoded.id, version),
      userId: decoded.id,
      version,
    };
  } catch {
    throw new Error('Invalid refresh token');
  }
};

export { signToken, verifyRefreshToken, refreshAccessToken };
