import {
  Controller,
  Get,
  INestApplication,
  MiddlewareConsumer,
  Module,
  NestModule,
  Post,
  RequestMethod,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Server } from 'http';
import request from 'supertest';
import { adminCors } from './admin-cors';
import { parseTrustProxy } from './admin-network';
import { IpAllowlistMiddleware } from './ip-allowlist.middleware';

@Controller('admin')
class FakeAdminController {
  @Get('me')
  me() {
    return { ok: true };
  }

  @Post('auth/sign-in')
  signIn() {
    return { ok: true };
  }
}

@Controller()
class FakeAppController {
  @Get('ping')
  ping() {
    return 'pong';
  }
}

// Wired as in main.ts and AdminModule, without the database
@Module({ controllers: [FakeAdminController, FakeAppController] })
class FakeModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(IpAllowlistMiddleware)
      .forRoutes({ path: 'admin/*splat', method: RequestMethod.ALL });
  }
}

const PROD = 'https://ecampusmart-admin.pages.dev';
const PREVIEW = 'https://4a1b2c3d.ecampusmart-admin.pages.dev';

const startApp = async (env: Record<string, string | undefined>) => {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
  }
  try {
    const moduleRef = await Test.createTestingModule({
      imports: [FakeModule],
    }).compile();
    const app = moduleRef.createNestApplication<NestExpressApplication>({
      logger: false,
    });
    app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));
    app.enableCors(adminCors().delegate);
    await app.init();
    return app;
  } finally {
    process.env = saved;
  }
};

describe('admin CORS and IP allowlist over HTTP', () => {
  let app: INestApplication;
  const http = () => request(app.getHttpServer() as Server);
  afterEach(() => app?.close());

  describe('CORS', () => {
    beforeEach(async () => {
      app = await startApp({
        ADMIN_CORS_ORIGINS: `${PROD}, https://*.ecampusmart-admin.pages.dev`,
        ADMIN_IP_ALLOWLIST: undefined,
      });
    });

    it('answers the preflight for the web app', async () => {
      const res = await http()
        .options('/admin/auth/sign-in')
        .set('Origin', PREVIEW)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'authorization,content-type');

      expect(res.status).toBe(204);
      expect(res.headers['access-control-allow-origin']).toBe(PREVIEW);
      expect(res.headers['access-control-allow-methods']).toBe(
        'GET,POST,PATCH,PUT,DELETE',
      );
      expect(res.headers['access-control-allow-headers']).toBe(
        'Authorization,Content-Type',
      );
      expect(res.headers['access-control-allow-credentials']).toBeUndefined();
      expect(res.headers['access-control-max-age']).toBe('600');
    });

    it('adds the origin header to admin responses', async () => {
      const res = await http().get('/admin/me').set('Origin', PROD);
      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBe(PROD);
    });

    it('sends no CORS headers to another origin', async () => {
      const res = await http()
        .options('/admin/auth/sign-in')
        .set('Origin', 'https://evil.pages.dev')
        .set('Access-Control-Request-Method', 'POST');
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('leaves the app routes without CORS, as before', async () => {
      const res = await http().get('/ping').set('Origin', PROD);
      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('IP allowlist', () => {
    it('lets everyone through while it is empty', async () => {
      app = await startApp({ ADMIN_IP_ALLOWLIST: '' });
      await http().get('/admin/me').expect(200);
    });

    it('refuses an address outside the list with IP_NOT_ALLOWED', async () => {
      app = await startApp({
        ADMIN_IP_ALLOWLIST: '203.0.113.0/24',
        TRUST_PROXY: undefined,
      });
      const res = await http().post('/admin/auth/sign-in').expect(403);
      expect(res.body).toEqual({
        statusCode: 403,
        message: 'The admin back office cannot be reached from this network',
        error: 'Forbidden',
        code: 'IP_NOT_ALLOWED',
      });
    });

    it('allows a listed address', async () => {
      // supertest connects from loopback
      app = await startApp({ ADMIN_IP_ALLOWLIST: '127.0.0.1, ::1' });
      await http().get('/admin/me').expect(200);
    });

    it('does not touch the app routes', async () => {
      app = await startApp({ ADMIN_IP_ALLOWLIST: '203.0.113.7' });
      await http().get('/ping').expect(200);
    });

    it('ignores X-Forwarded-For unless a proxy is trusted', async () => {
      app = await startApp({
        ADMIN_IP_ALLOWLIST: '203.0.113.7',
        TRUST_PROXY: undefined,
      });
      await http()
        .get('/admin/me')
        .set('X-Forwarded-For', '203.0.113.7')
        .expect(403);
    });

    it('uses the address the trusted proxy reports', async () => {
      app = await startApp({
        ADMIN_IP_ALLOWLIST: '203.0.113.7',
        TRUST_PROXY: '1',
      });
      // A forged address in front of the proxy's own entry does not count
      await http()
        .get('/admin/me')
        .set('X-Forwarded-For', '198.51.100.1, 203.0.113.7')
        .expect(200);
      await http()
        .get('/admin/me')
        .set('X-Forwarded-For', '203.0.113.7, 198.51.100.1')
        .expect(403);
    });

    it('still answers the CORS preflight for an allowed origin', async () => {
      app = await startApp({ ADMIN_IP_ALLOWLIST: '203.0.113.7' });
      const res = await http()
        .options('/admin/me')
        .set('Origin', PROD)
        .set('Access-Control-Request-Method', 'GET');
      expect(res.status).toBe(204);
    });
  });
});
