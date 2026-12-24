import {
  AppConfigService,
  DEFAULT_APP_CONFIG,
  appConfigView,
} from './app-config.service';
import { MaintenanceMiddleware } from './maintenance.middleware';

const serviceWith = (row: unknown) => {
  const findOneBy = jest.fn(() => Promise.resolve(row));
  return {
    service: new AppConfigService({ manager: { findOneBy } } as never),
    findOneBy,
  };
};

describe('app config', () => {
  it('forces nothing and has no maintenance until a super-admin sets it', () => {
    expect(appConfigView(DEFAULT_APP_CONFIG)).toEqual({
      minAppVersion: { ios: '0.0.0', android: '0.0.0' },
      maintenance: { enabled: false, message: null },
      banner: null,
      updatedAt: null,
    });
  });

  it('keeps the switches for a few seconds, and forgets them after a change', async () => {
    const { service, findOneBy } = serviceWith(null);
    await service.current();
    await service.current();
    expect(findOneBy).toHaveBeenCalledTimes(1);
    service.forget();
    await service.current();
    expect(findOneBy).toHaveBeenCalledTimes(2);
  });

  it('answers 503 MAINTENANCE while on, and lets calls through when off', async () => {
    const respond = (enabled: boolean) => {
      const res = { status: jest.fn(), json: jest.fn() };
      res.status.mockReturnValue(res);
      const next = jest.fn();
      const config = {
        current: () =>
          Promise.resolve({
            ...DEFAULT_APP_CONFIG,
            maintenanceEnabled: enabled,
          }),
      };
      return new MaintenanceMiddleware(config as never)
        .use({} as never, res as never, next)
        .then(() => ({ res, next }));
    };
    const off = await respond(false);
    expect(off.next).toHaveBeenCalled();
    const on = await respond(true);
    expect(on.next).not.toHaveBeenCalled();
    expect(on.res.status).toHaveBeenCalledWith(503);
    expect(on.res.json).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'MAINTENANCE' }),
    );
  });
});
