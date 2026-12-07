import type { NextFunction, Request, Response } from 'express';

import { ChatService } from 'src/chat/chat.service';
import { signToken } from 'utils/signToken';

import { AuthService } from './auth.service';
import { ProtectMiddleware } from './middlewares/protect.middleware';

const USER = 'user-1';

beforeAll(() => {
  process.env.JWT_SECRET = 'access-secret';
  process.env.JWT_REFRESH_SECRET = 'refresh-secret';
  process.env.JWT_EXPIRES_IN = '1h';
  process.env.JWT_REFRESH_EXPIRES_IN = '1h';
});

describe('DELETE /auth/me', () => {
  const setup = () => {
    const row = { id: USER, isActive: true, tokenVersion: 2 };
    const manager = {
      update: jest.fn((_entity: unknown, _where: object, changes: object) => {
        Object.assign(row, changes);
        return { affected: 1 };
      }),
      increment: jest.fn(
        (
          _entity: unknown,
          _where: object,
          column: 'tokenVersion',
          by: number,
        ) => {
          row[column] += by;
        },
      ),
    };
    const dataSource = {
      transaction: (work: (m: typeof manager) => unknown) => work(manager),
    };
    const pushTokens = { delete: jest.fn() };
    const chatGateway = { disconnectUser: jest.fn() };
    const unused = {} as never;

    const service = new AuthService(
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      unused,
      dataSource as never,
      pushTokens as never,
      chatGateway as never,
    );

    return { service, row, pushTokens, chatGateway };
  };

  it('deactivates the account and ends its sessions on every phone', async () => {
    const { service, row, pushTokens, chatGateway } = setup();

    await service.deactivateUser(USER);

    expect(row.isActive).toBe(false);
    // Every token made before this no longer matches
    expect(row.tokenVersion).toBe(3);
    expect(pushTokens.delete).toHaveBeenCalledWith({ userId: USER });
    expect(chatGateway.disconnectUser).toHaveBeenCalledWith(USER);
  });
});

describe('requests from a deleted account', () => {
  const request = async (user: object) => {
    const repo = {
      createQueryBuilder: () => {
        const builder = {
          addSelect: () => builder,
          where: () => builder,
          getOne: () => ({ ...user }),
        };
        return builder;
      },
    };
    const next = jest.fn();

    await new ProtectMiddleware(repo as never).use(
      {
        headers: { authorization: `Bearer ${signToken(USER, 0).token}` },
      } as Request,
      { locals: {} } as unknown as Response,
      next as NextFunction,
    );

    return next;
  };

  it('get a 401 even with a token that still matches', async () => {
    await expect(
      request({ id: USER, isActive: false, tokenVersion: 0 }),
    ).rejects.toThrow('This account has been deleted');
  });

  it('still go through for an active account', async () => {
    const next = await request({ id: USER, isActive: true, tokenVersion: 0 });

    expect(next).toHaveBeenCalled();
  });

  it("can't open a chat socket", async () => {
    const users = {
      findOne: () => ({ id: USER, isActive: false, tokenVersion: 0 }),
    };
    const stores = { find: () => [] };
    const unused = {} as never;
    const chat = new ChatService(
      unused,
      unused,
      users as never,
      stores as never,
      stores as never,
      unused,
      unused,
      unused,
    );

    await expect(chat.findUserStoreIds(USER, 0)).resolves.toBeNull();
    await expect(chat.findUserStoreIds(USER)).resolves.toBeNull();
  });
});
