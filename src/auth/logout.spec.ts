import { UnauthorizedException } from '@nestjs/common';
import * as jsonwebtoken from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';

import { ChatGateway } from 'src/chat/chat.gateway';
import { ChatService } from 'src/chat/chat.service';
import { socketSession } from 'src/chat/socket-auth';
import { refreshAccessToken, signToken, tokenVersionOf } from 'utils/signToken';

import { AuthService } from './auth.service';
import { ProtectMiddleware } from './middlewares/protect.middleware';

// Lets every user through: these specs aren't about suspensions
const allowAll = {
  assertCanUse: () => Promise.resolve(),
  assertCanUseById: () => Promise.resolve(),
} as never;

// jsonwebtoken ships without types here
const jwt = jsonwebtoken as unknown as {
  sign: (payload: object, secret: string, options?: object) => string;
  decode: (token: string) => Record<string, unknown>;
};

const USER = 'user-1';

beforeAll(() => {
  process.env.JWT_SECRET = 'access-secret';
  process.env.JWT_REFRESH_SECRET = 'refresh-secret';
  process.env.JWT_EXPIRES_IN = '1h';
  process.env.JWT_REFRESH_EXPIRES_IN = '1h';
});

// A user table with one row, like the repo methods the code uses
const makeUsers = (tokenVersion: number | undefined) => {
  const row = { id: USER, isActive: true, firstName: 'Ada', tokenVersion };

  return {
    row,
    repo: {
      findOne: jest.fn(({ where }: { where: { id: string } }) =>
        where.id === USER ? { ...row } : null,
      ),
      increment: jest.fn(
        (where: { id: string }, column: 'tokenVersion', by: number) => {
          if (where.id === USER) row[column] = (row[column] ?? 0) + by;
        },
      ),
      createQueryBuilder: () => {
        let id: string | undefined;
        const builder = {
          addSelect: () => builder,
          where: (_sql: string, params: { id: string }) => {
            id = params.id;
            return builder;
          },
          getOne: () => (id === USER ? { ...row } : null),
        };
        return builder;
      },
    },
  };
};

describe('token versions', () => {
  it('puts the version in both tokens', () => {
    const { token, refreshToken } = signToken(USER, 3);

    expect(jwt.decode(token)).toMatchObject({ id: USER, v: 3 });
    expect(jwt.decode(refreshToken)).toMatchObject({ id: USER, v: 3 });
  });

  it('keeps the refresh token’s version on the new access token', async () => {
    const { refreshToken } = signToken(USER, 2);

    const refreshed = await refreshAccessToken(refreshToken);

    expect(refreshed).toMatchObject({ userId: USER, version: 2 });
    expect(jwt.decode(refreshed.token)).toMatchObject({ id: USER, v: 2 });
  });

  it('counts a token from before versions as version 0', () => {
    expect(tokenVersionOf({})).toBe(0);
    expect(tokenVersionOf({ v: 'x' })).toBe(0);
    expect(tokenVersionOf({ v: 4 })).toBe(4);
  });
});

describe('ProtectMiddleware', () => {
  const run = async (
    users: ReturnType<typeof makeUsers>,
    token: string,
  ): Promise<Record<string, unknown>> => {
    const middleware = new ProtectMiddleware(users.repo as never, allowAll);
    const res = { locals: {} as Record<string, unknown> };
    const next = jest.fn();

    await middleware.use(
      { headers: { authorization: `Bearer ${token}` } } as Request,
      res as unknown as Response,
      next as NextFunction,
    );

    expect(next).toHaveBeenCalled();
    return res.locals.user as Record<string, unknown>;
  };

  it('lets in a token with the current version, without the version', async () => {
    const user = await run(makeUsers(2), signToken(USER, 2).token);

    expect(user.id).toBe(USER);
    expect(user).not.toHaveProperty('tokenVersion');
  });

  it('lets in an old token without a version until the first logout', async () => {
    const old = jwt.sign({ id: USER }, 'access-secret', { expiresIn: '1h' });

    await expect(run(makeUsers(0), old)).resolves.toBeDefined();
    await expect(run(makeUsers(1), old)).rejects.toThrow(
      'Your session has ended, please log in again',
    );
  });

  it('refuses a token from before the user logged out', async () => {
    await expect(run(makeUsers(3), signToken(USER, 2).token)).rejects.toThrow(
      UnauthorizedException,
    );
  });
});

describe('AuthService logout', () => {
  const setup = (tokenVersion = 0) => {
    const users = makeUsers(tokenVersion);
    const pushTokens = { delete: jest.fn() };
    const chatGateway = { disconnectUser: jest.fn() };
    const unused = {} as never;

    const service = new AuthService(
      users.repo as never,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      pushTokens as never,
      chatGateway as never,
      allowAll,
    );

    return { service, users, pushTokens, chatGateway };
  };

  it('ends every session and removes the push tokens', async () => {
    const { service, users, pushTokens, chatGateway } = setup(4);

    await expect(service.logout(USER)).resolves.toEqual({
      status: 'success',
      message: 'Logged out on all devices',
    });

    expect(users.row.tokenVersion).toBe(5);
    expect(pushTokens.delete).toHaveBeenCalledWith({ userId: USER });
    expect(chatGateway.disconnectUser).toHaveBeenCalledWith(USER);
  });

  it('refreshes a token from the current session', async () => {
    const { service } = setup(1);

    const result = await service.refreshToken(signToken(USER, 1).refreshToken);

    expect(jwt.decode(result.token)).toMatchObject({ id: USER, v: 1 });
  });

  it("doesn't refresh a token from before logging out", async () => {
    const { service } = setup(1);
    const { refreshToken } = signToken(USER, 1);

    await service.logout(USER);

    await expect(service.refreshToken(refreshToken)).rejects.toThrow(
      'Invalid refresh token',
    );
  });
});

describe('sockets after logout', () => {
  it('reads the version from the socket’s token', () => {
    const { token } = signToken(USER, 7);

    expect(socketSession({ auth: { token }, headers: {} })).toEqual({
      id: USER,
      version: 7,
    });
  });

  it("doesn't find the user for a token from before logging out", async () => {
    const users = makeUsers(2);
    const stores = { find: jest.fn(() => []) };
    const unused = {} as never;
    const chat = new ChatService(
      unused,
      unused,
      users.repo as never,
      stores as never,
      stores as never,
      unused,
      unused,
      unused,
      unused,
    );

    await expect(chat.findUserStoreIds(USER, 1)).resolves.toBeNull();
    await expect(chat.findUserStoreIds(USER, 2)).resolves.toEqual({
      productStoreIds: [],
      serviceStoreIds: [],
    });
    // Callers that aren't checking a token
    await expect(chat.findUserStoreIds(USER)).resolves.not.toBeNull();
  });

  it('closes every socket the user has open', () => {
    const disconnectSockets = jest.fn();
    const server = { in: jest.fn(() => ({ disconnectSockets })) };
    const gateway = new ChatGateway({} as never, {} as never, {} as never);
    Object.assign(gateway, { server });

    gateway.disconnectUser(USER);

    expect(server.in).toHaveBeenCalledWith(`session-${USER}`);
    expect(disconnectSockets).toHaveBeenCalledWith(true);
  });

  it('turns away a socket whose token is from before logging out', async () => {
    const chatService = { findUserStoreIds: jest.fn(() => null) };
    const gateway = new ChatGateway(
      chatService as never,
      {} as never,
      {} as never,
    );
    const client = {
      id: 'socket-1',
      handshake: { auth: { token: signToken(USER, 1).token }, headers: {} },
      data: {},
      join: jest.fn(),
      disconnect: jest.fn(),
    };
    jest.spyOn(console, 'log').mockImplementation(() => undefined);

    await gateway.handleConnection(client as never);

    expect(chatService.findUserStoreIds).toHaveBeenCalledWith(USER, 1);
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(client.join).not.toHaveBeenCalled();
  });
});
