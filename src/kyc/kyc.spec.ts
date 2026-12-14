import { createHmac } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import axios from 'axios';
import { Logger } from '@nestjs/common';
import {
  DiditClient,
  type DiditResponse,
  mapDiditResponse,
} from './didit.client';
import { isValidKycDob } from './dto/verify-nin.dto';
import { decryptNin, encryptNin, hashNin } from './nin-crypto';
import { KycService } from './kyc.service';
import { KycVerifiedGuard } from './kyc-verified.guard';
import { toKycSummary } from './kyc.constants';

process.env.KYC_ENCRYPTION_KEY = 'test-key-that-is-at-least-32-characters-long';

describe('mapDiditResponse', () => {
  // Didit's answer, as its docs show it: the result is under database_validation
  const answer = (result: object, requestId = 'r1') =>
    ({
      request_id: requestId,
      database_validation: { issuing_state: 'NGA', ...result },
      vendor_data: 'u1',
    }) as DiditResponse;

  it('verifies only an Approved full match', () => {
    expect(
      mapDiditResponse(
        answer({ status: 'Approved', match_type: 'full_match' }),
      ),
    ).toEqual({ kind: 'result', status: 'verified', requestId: 'r1' });
  });

  // What Didit's sandbox always answers
  it('verifies the sandbox answer', () => {
    expect(
      mapDiditResponse(
        answer({
          status: 'Approved',
          match_type: 'full_match',
          match_score: 100,
          validations: [{ outcome_code: 'MATCH' }],
          warnings: [],
        }),
      ),
    ).toMatchObject({ status: 'verified' });
  });

  it('sends an Approved partial match to review', () => {
    expect(
      mapDiditResponse(
        answer({ status: 'Approved', match_type: 'partial_match' }),
      ),
    ).toMatchObject({ status: 'in_review' });
  });

  it('maps In Review and Declined', () => {
    expect(mapDiditResponse(answer({ status: 'In Review' }))).toMatchObject({
      status: 'in_review',
    });
    expect(
      mapDiditResponse(answer({ status: 'Declined', match_type: 'no_match' })),
    ).toMatchObject({ status: 'declined' });
    expect(
      mapDiditResponse(
        answer({
          status: 'Declined',
          validations: [{ outcome_code: 'DOCUMENT_NOT_FOUND' }],
        }),
      ),
    ).toMatchObject({ status: 'declined' });
  });

  it('ignores a status outside database_validation', () => {
    expect(
      mapDiditResponse({
        request_id: 'r1',
        status: 'Approved',
        match_type: 'full_match',
      } as never),
    ).toMatchObject({ status: 'in_review' });
  });

  it('treats a registry outage as unavailable', () => {
    expect(
      mapDiditResponse(
        answer({
          status: 'In Review',
          validations: [{ outcome_code: 'REGISTRY_UNAVAILABLE' }],
        }),
      ),
    ).toEqual({ kind: 'unavailable' });
    expect(
      mapDiditResponse(
        answer({ status: 'Approved', errors: [{ code: 'REGISTRY_ERROR' }] }),
      ),
    ).toEqual({ kind: 'unavailable' });
  });
});

describe('isValidKycDob', () => {
  const today = new Date(Date.UTC(2026, 11, 10));
  it.each([
    ['2000-02-29', true],
    ['2013-12-10', true],
    ['2013-12-11', false],
    ['2001-02-29', false],
    ['2000-13-01', false],
    ['10/12/2000', false],
    ['2030-01-01', false],
  ])('%s → %s', (dob, ok) => expect(isValidKycDob(dob, today)).toBe(ok));
});

describe('nin crypto', () => {
  it('round-trips and never stores the NIN in clear', () => {
    const stored = encryptNin('12345678901');
    expect(stored).not.toContain('12345678901');
    expect(decryptNin(stored)).toBe('12345678901');
    expect(encryptNin('12345678901')).not.toBe(stored);
    expect(hashNin('12345678901')).toBe(hashNin('12345678901'));
  });
});

describe('toKycSummary', () => {
  it('defaults to unverified', () => {
    expect(toKycSummary(null)).toEqual({
      status: 'unverified',
      ninLastDigits: null,
      verifiedAt: null,
    });
  });
});

const makeService = (
  opts: { mode?: string; user?: object; didit?: object } = {},
) => {
  const users = {
    findOne: jest.fn().mockResolvedValue(
      opts.user ?? {
        id: 'u1',
        firstName: 'Ada',
        lastName: 'Obi',
        kycStatus: 'unverified',
      },
    ),
    exists: jest.fn().mockResolvedValue(false),
    update: jest.fn().mockResolvedValue({}),
  };
  const checks = {
    update: jest.fn(),
    delete: jest.fn(),
  };
  const txRepo = {
    exists: jest.fn().mockResolvedValue(false),
    count: jest.fn().mockResolvedValue(0),
    create: jest.fn((x: object) => x),
    save: jest.fn((x: object) => ({ id: 'c1', ...x })),
  };
  const dataSource = {
    transaction: jest.fn((fn: (m: unknown) => unknown) =>
      fn({ query: jest.fn(), getRepository: () => txRepo }),
    ),
  };
  const didit = {
    checkNin: jest.fn().mockResolvedValue(
      opts.didit ?? {
        kind: 'result',
        status: 'verified',
        requestId: 'req-1',
      },
    ),
  };
  const config = {
    get: (k: string) =>
      ({ DIDIT_MODE: opts.mode ?? 'live', DIDIT_WEBHOOK_SECRET: 'whsec' })[k],
  };
  const notifications = { create: jest.fn() };
  const push = { send: jest.fn() };

  const service = new KycService(
    users as never,
    checks as never,
    dataSource as never,
    didit as never,
    config as never,
    notifications as never,
    push as never,
  );

  return { service, users, checks, txRepo, didit, notifications, push };
};

// What the first users.update call wrote
const savedWith = (mock: jest.Mock) =>
  (mock.mock.calls[0] as [unknown, Record<string, string>])[1];

const dto = { nin: '12345678901', dateOfBirth: '2000-01-31' };

describe('KycService.verifyNin', () => {
  it('verifies, stores the NIN encrypted and returns only the last 3 digits', async () => {
    const { service, users, didit, checks } = makeService();
    const res = await service.verifyNin('u1', dto);

    expect(didit.checkNin).toHaveBeenCalledWith({
      nin: '12345678901',
      dateOfBirth: '2000-01-31',
      firstName: 'Ada',
      lastName: 'Obi',
      userId: 'u1',
    });
    expect(res.data).toMatchObject({
      status: 'verified',
      ninLastDigits: '901',
    });
    expect(JSON.stringify(res)).not.toContain('12345678901');

    const saved = savedWith(users.update);
    expect(saved).toMatchObject({
      kycStatus: 'verified',
      ninLastDigits: '901',
      kycRequestId: 'req-1',
    });
    expect(saved.ninEncrypted).not.toContain('12345678901');
    expect(checks.update).toHaveBeenCalledWith(
      { id: 'c1' },
      { status: 'verified', requestId: 'req-1' },
    );
  });

  it('409s when already verified or in review', async () => {
    for (const kycStatus of ['verified', 'in_review']) {
      const { service } = makeService({ user: { id: 'u1', kycStatus } });
      await expect(service.verifyNin('u1', dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
    }
  });

  it('409s when the NIN is verified on another account', async () => {
    const { service, users, didit } = makeService();
    users.exists.mockResolvedValue(true);
    await expect(service.verifyNin('u1', dto)).rejects.toThrow(
      'another account',
    );
    expect(didit.checkNin).not.toHaveBeenCalled();
  });

  it('429s after 3 checks in 24 hours', async () => {
    const { service, txRepo, didit } = makeService();
    txRepo.count.mockResolvedValue(3);
    const err = await service
      .verifyNin('u1', dto)
      .catch((e: HttpException) => e);
    expect((err as HttpException).getStatus()).toBe(429);
    expect(didit.checkNin).not.toHaveBeenCalled();
  });

  it('503s without counting when NIMC is unreachable', async () => {
    const { service, checks, users } = makeService({
      didit: { kind: 'unavailable' },
    });
    await expect(service.verifyNin('u1', dto)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(checks.delete).toHaveBeenCalledWith({ id: 'c1' });
    expect(users.update).not.toHaveBeenCalled();
  });

  it('400s without counting when NIMC rejects the input', async () => {
    const { service, checks } = makeService({
      didit: { kind: 'rejected-input' },
    });
    await expect(service.verifyNin('u1', dto)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(checks.delete).toHaveBeenCalled();
  });

  it('answers the sandbox test NINs without calling Didit', async () => {
    const { service, didit } = makeService({ mode: 'sandbox' });
    const declined = await service.verifyNin('u1', {
      ...dto,
      nin: '00000000001',
    });
    expect(declined.data.status).toBe('declined');
    const review = await service.verifyNin('u1', {
      ...dto,
      nin: '00000000002',
    });
    expect(review.data.status).toBe('in_review');
    await expect(
      service.verifyNin('u1', { ...dto, nin: '00000000003' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(didit.checkNin).not.toHaveBeenCalled();
  });

  describe('without KYC_ENCRYPTION_KEY on the server', () => {
    const key = process.env.KYC_ENCRYPTION_KEY;
    afterEach(() => {
      process.env.KYC_ENCRYPTION_KEY = key;
    });

    it.each([undefined, 'too-short'])(
      '503s (not 500) without counting a check, key %s',
      async (value) => {
        if (value === undefined) delete process.env.KYC_ENCRYPTION_KEY;
        else process.env.KYC_ENCRYPTION_KEY = value;
        const { service, txRepo, didit } = makeService({ mode: 'sandbox' });

        await expect(
          service.verifyNin('u1', { ...dto, nin: '00000000001' }),
        ).rejects.toThrow("NIN checks aren't set up on this server yet");
        expect(txRepo.save).not.toHaveBeenCalled();
        expect(didit.checkNin).not.toHaveBeenCalled();
      },
    );
  });

  it('gives the check back when saving the answer fails (a 500)', async () => {
    const { service, users, checks } = makeService();
    users.update.mockRejectedValue(new Error('connection lost'));

    await expect(service.verifyNin('u1', dto)).rejects.toThrow(
      'connection lost',
    );
    expect(checks.delete).toHaveBeenCalledWith({ id: 'c1' });
  });

  it('gives the check back when Didit throws', async () => {
    const { service, didit, checks } = makeService();
    didit.checkNin.mockRejectedValue(new Error('boom'));

    await expect(service.verifyNin('u1', dto)).rejects.toThrow('boom');
    expect(checks.delete).toHaveBeenCalledWith({ id: 'c1' });
  });

  it('counts the check when NIMC answered but the NIN was taken meanwhile', async () => {
    const { service, users, checks } = makeService();
    users.update.mockRejectedValue({ code: '23505' });

    await expect(service.verifyNin('u1', dto)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(checks.delete).not.toHaveBeenCalled();
  });

  it('treats DIDIT_MODE as sandbox whatever its case or spacing', async () => {
    const { service, didit } = makeService({ mode: ' Sandbox ' });
    const res = await service.verifyNin('u1', { ...dto, nin: '00000000001' });
    expect(res.data.status).toBe('declined');
    expect(didit.checkNin).not.toHaveBeenCalled();
  });

  it('sends the test NINs to Didit in live mode', async () => {
    const { service, didit } = makeService({ mode: 'live' });
    await service.verifyNin('u1', { ...dto, nin: '00000000001' });
    expect(didit.checkNin).toHaveBeenCalled();
  });
});

describe('KycService.reset', () => {
  it('404s in live mode', async () => {
    const { service } = makeService({ mode: 'live' });
    await expect(service.reset('u1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('clears status and tries in sandbox', async () => {
    const { service, users, checks } = makeService({ mode: 'sandbox' });
    const res = await service.reset('u1');
    expect(res.data.status).toBe('unverified');
    expect(savedWith(users.update)).toMatchObject({
      kycStatus: 'unverified',
      ninHash: null,
    });
    expect(checks.delete).toHaveBeenCalledWith({ userId: 'u1' });
  });
});

describe('KycService webhook', () => {
  const body = Buffer.from('{"session_id":"req-1"}');
  const sig = createHmac('sha256', 'whsec').update(body).digest('hex');
  const now = 1_800_000_000;

  it('accepts a valid signature, current or previous', () => {
    const { service } = makeService();
    expect(() =>
      service.verifyWebhook(
        body,
        { 'x-signature': sig, 'x-timestamp': String(now) },
        now,
      ),
    ).not.toThrow();
    expect(() =>
      service.verifyWebhook(
        body,
        {
          'x-signature': 'ab',
          'x-signature-previous': sig,
          'x-timestamp': String(now),
        },
        now,
      ),
    ).not.toThrow();
  });

  // As Didit sends it: spaced, keys unsorted, Unicode escaped. X-Signature-V2
  // signs the canonical form, so it still matches after any re-encoding
  it('accepts X-Signature-V2 over the canonical JSON', () => {
    const { service } = makeService();
    const sent = Buffer.from(
      '{"webhook_type": "status.updated", "status": "Approved", "session_id": "req-1", "decision": {"name": "Jos\\u00e9", "score": 100}}',
    );
    const canonical =
      '{"decision":{"name":"José","score":100},"session_id":"req-1","status":"Approved","webhook_type":"status.updated"}';
    const v2 = createHmac('sha256', 'whsec').update(canonical).digest('hex');

    expect(() =>
      service.verifyWebhook(
        sent,
        { 'x-signature-v2': v2, 'x-timestamp': String(now) },
        now,
      ),
    ).not.toThrow();
    expect(() =>
      service.verifyWebhook(
        sent,
        {
          'x-signature-v2': 'ab',
          'x-signature-v2-previous': v2,
          'x-timestamp': String(now),
        },
        now,
      ),
    ).not.toThrow();
  });

  it('rejects a V2 signature made with another secret', () => {
    const { service } = makeService();
    const v2 = createHmac('sha256', 'other-secret')
      .update('{"session_id":"req-1"}')
      .digest('hex');

    expect(() =>
      service.verifyWebhook(
        body,
        { 'x-signature-v2': v2, 'x-timestamp': String(now) },
        now,
      ),
    ).toThrow('Invalid signature');
  });

  it('rejects a bad or stale signature', () => {
    const { service } = makeService();
    expect(() =>
      service.verifyWebhook(
        body,
        { 'x-signature': 'deadbeef', 'x-timestamp': String(now) },
        now,
      ),
    ).toThrow(UnauthorizedException);
    expect(() =>
      service.verifyWebhook(
        body,
        { 'x-signature': sig, 'x-timestamp': String(now - 301) },
        now,
      ),
    ).toThrow(UnauthorizedException);
  });

  it('settles an in-review check and notifies the user', async () => {
    const { service, users, notifications, push } = makeService({
      user: { id: 'u1', kycStatus: 'in_review', kycRequestId: 'req-1' },
    });
    await service.settleFromWebhook({
      webhook_type: 'status.updated',
      session_id: 'req-1',
      status: 'Approved',
      vendor_data: 'u1',
    });
    expect(savedWith(users.update)).toMatchObject({
      kycStatus: 'verified',
    });
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'kyc-updated',
        data: { status: 'verified' },
      }),
    );
    expect(push.send).toHaveBeenCalledWith(
      ['u1'],
      expect.objectContaining({
        data: { type: 'kyc-updated', status: 'verified' },
      }),
    );
  });

  it('ignores repeats and checks that are not in review', async () => {
    const { service, users, notifications } = makeService({
      user: { id: 'u1', kycStatus: 'verified' },
    });
    await service.settleFromWebhook({
      webhook_type: 'status.updated',
      session_id: 'req-1',
      status: 'Declined',
    });
    expect(users.update).not.toHaveBeenCalled();
    expect(notifications.create).not.toHaveBeenCalled();
  });
});

describe('KycVerifiedGuard', () => {
  const contextFor = (userId?: string) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({
          res: { locals: { user: userId ? { id: userId } : undefined } },
        }),
      }),
    }) as never;

  const guardWith = (required: string | undefined, verified: boolean) =>
    new KycVerifiedGuard(
      { isVerified: jest.fn().mockResolvedValue(verified) } as never,
      {
        get: (k: string) =>
          k === 'KYC_WITHDRAWALS_REQUIRE_NIN' ? required : undefined,
      } as never,
    );

  it.each([undefined, '', 'true'])(
    '403s unverified users by default (switch %s)',
    async (required) => {
      await expect(
        guardWith(required, false).canActivate(contextFor('u1')),
      ).rejects.toThrow('Verify your identity with your NIN');
    },
  );

  it.each(['false', ' FALSE '])(
    'lets unverified users through only when switched off (%s)',
    async (required) => {
      await expect(
        guardWith(required, false).canActivate(contextFor('u1')),
      ).resolves.toBe(true);
    },
  );

  it('403s a request with no signed-in user', async () => {
    await expect(
      guardWith(undefined, true).canActivate(contextFor()),
    ).rejects.toThrow('Verify your identity with your NIN');
  });

  it('lets verified users through', async () => {
    await expect(
      guardWith(undefined, true).canActivate(contextFor('u1')),
    ).resolves.toBe(true);
  });
});

describe('DiditClient', () => {
  const post = jest.spyOn(axios, 'post');
  const client = new DiditClient({
    get: (k: string) => (k === 'DIDIT_API_KEY' ? 'key' : undefined),
  } as never);
  const input = {
    nin: '12345678901',
    firstName: 'Ada',
    lastName: 'Obi',
    dateOfBirth: '2000-01-31',
    userId: 'u1',
  };

  afterAll(() => post.mockRestore());

  // The sandbox reply the app team got from Didit
  it("verifies the reply Didit's sandbox sends", async () => {
    post.mockResolvedValueOnce({
      status: 200,
      data: {
        request_id: 'req-9',
        database_validation: {
          status: 'Approved',
          match_type: 'full_match',
          match_score: 100,
          issuing_state: 'NGA',
          validations: [{ outcome_code: 'MATCH' }],
          warnings: [],
        },
        vendor_data: 'u1',
        metadata: null,
      },
    });

    await expect(client.checkNin(input)).resolves.toEqual({
      kind: 'result',
      status: 'verified',
      requestId: 'req-9',
    });
  });

  it("logs a reply it cannot read as its own failure, not Didit's", async () => {
    const error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    post.mockResolvedValueOnce({
      status: 200,
      data: { request_id: 'r', database_validation: { status: 7 } },
    });

    await expect(client.checkNin(input)).resolves.toEqual({
      kind: 'unavailable',
    });
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining("Couldn't read Didit's 200 reply"),
      expect.anything(),
    );
    error.mockRestore();
  });
});
