import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Server } from 'http';
import request from 'supertest';
import { StaffSession } from '../entities/staff-session.entity';
import { Staff } from '../entities/staff.entity';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthService } from './admin-auth.service';
import { StaffAuthGuard } from './staff-auth.guard';

// POST /admin/auth/set-password as the contract has it (setStaffPassword):
// 200 with the envelope, 400 VALIDATION_FAILED, 409 INVALID_STATE
describe('POST /admin/auth/set-password', () => {
  let app: INestApplication;
  let affected = 1;
  const execute = jest.fn(() => Promise.resolve({ affected }));
  const builder = {
    update: () => builder,
    set: () => builder,
    where: () => builder,
    andWhere: () => builder,
    execute,
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminAuthController],
      providers: [
        AdminAuthService,
        StaffAuthGuard,
        {
          provide: getRepositoryToken(Staff),
          useValue: { createQueryBuilder: () => builder },
        },
        { provide: getRepositoryToken(StaffSession), useValue: {} },
      ],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(() => app.close());

  const send = (body: object) =>
    request(app.getHttpServer() as Server)
      .post('/admin/auth/set-password')
      .send(body);

  it('sets the password without a staff token', async () => {
    affected = 1;
    const res = await send({ token: 'abc', password: 'a-long-password' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: 'success',
      message: 'Password set. Sign in to set up two-factor',
    });
  });

  it('answers an expired or used link with 409 INVALID_STATE', async () => {
    affected = 0;
    const res = await send({ token: 'used', password: 'a-long-password' });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      statusCode: 409,
      message: 'This invite link has expired or was already used',
      error: 'Conflict',
      code: 'INVALID_STATE',
    });
  });

  it.each([
    [{ token: 'abc', password: 'short' }],
    [{ token: 'abc' }],
    [{ password: 'a-long-password' }],
    [{ token: 'abc', password: 'x'.repeat(201) }],
  ])('answers %j with 400 VALIDATION_FAILED', async (body) => {
    execute.mockClear();
    const res = await send(body);
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(execute).not.toHaveBeenCalled();
  });
});
