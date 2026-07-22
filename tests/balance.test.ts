import { jest } from '@jest/globals';
import request from 'supertest';
import { logger } from '../src/config/logger.js';
import { XenaConnectionModel } from '../src/models/xena-connection.model.js';
import { MockXenaProvider } from '../src/providers/mock-xena.provider.js';
import { XenaAxiosTransport, XenaHttpClient } from '../src/providers/xena.client.js';
import { LiveXenaProvider } from '../src/providers/xena.provider.js';
import { ErrorCodes } from '../src/utils/errors.js';
import { auth, clearDatabase, createClient, createConnectedConnection, startTestApp } from './test-utils.js';

describe('balance API', () => {
  let ctx: Awaited<ReturnType<typeof startTestApp>>;

  beforeAll(async () => {
    ctx = await startTestApp();
  });

  afterAll(async () => {
    await ctx.stop();
  });

  beforeEach(async () => {
    await clearDatabase();
    ctx.provider.balanceCalls = 0;
  });

  it('lets an authenticated client retrieve only the current balance from its own connection', async () => {
    const { apiKey } = await createClient();
    const connectionId = await createConnectedConnection(ctx.app, apiKey);

    const response = await request(ctx.app).get(`/v1/connections/${connectionId}/balance`).set(auth(apiKey)).expect(200);

    expect(response.body.data).toEqual({ balance: 1_000_000 });
    expect(Object.keys(response.body.data)).toEqual(['balance']);
    expect(JSON.stringify(response.body)).not.toContain('mock-token');
    expect(JSON.stringify(response.body)).not.toContain('Admin-Token');
    expect(ctx.provider.balanceCalls).toBe(1);
  });

  it('requires a valid API key', async () => {
    await request(ctx.app).get('/v1/connections/con_missing/balance').expect(401);
    await request(ctx.app)
      .get('/v1/connections/con_missing/balance')
      .set({ Authorization: 'Bearer xra_live_bad_key' })
      .expect(401);
  });

  it('rejects invalid connection IDs', async () => {
    const { apiKey } = await createClient();

    await request(ctx.app).get('/v1/connections/not-a-connection/balance').set(auth(apiKey)).expect(400);
  });

  it('does not let one client read another client balance', async () => {
    const first = await createClient('First Client');
    const second = await createClient('Second Client');
    const connectionId = await createConnectedConnection(ctx.app, first.apiKey);

    await request(ctx.app).get(`/v1/connections/${connectionId}/balance`).set(auth(second.apiKey)).expect(404);
    expect(ctx.provider.balanceCalls).toBe(0);
  });

  it('rejects disconnected connections', async () => {
    const { apiKey } = await createClient();
    const challenge = await request(ctx.app)
      .post('/v1/connections/challenge')
      .set(auth(apiKey))
      .send({ displayName: 'Main agency account', username: 'agency@example.test', password: 'pw-secret' })
      .expect(200);

    const response = await request(ctx.app).get(`/v1/connections/${challenge.body.data.connectionId}/balance`).set(auth(apiKey)).expect(409);

    expect(response.body.error.code).toBe(ErrorCodes.CONNECTION_NOT_CONNECTED);
  });
});

describe('live provider balance', () => {
  function providerFor(
    get: XenaAxiosTransport['get'],
    options: { sendTokenCookie?: boolean; timezoneOffsetMinutes?: number } = {}
  ): LiveXenaProvider {
    return new LiveXenaProvider(
      new XenaHttpClient({
        baseURL: 'https://agency.xenalive.me/api',
        transport: { get, post: jest.fn() } as XenaAxiosTransport,
        sendTokenCookie: options.sendTokenCookie
      }),
      true,
      options.timezoneOffsetMinutes ?? -180
    );
  }

  it('calls listStatistic with timezoneOffset, Xena auth, and optional token cookie only', async () => {
    let calledPath = '';
    let requestConfig: { headers?: Record<string, string>; params?: Record<string, string | number> } | undefined;
    const get = jest.fn(async (path: string, config?: { headers?: Record<string, string>; params?: Record<string, string | number> }) => {
      calledPath = path;
      requestConfig = config;
      return {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        data: { code: 200, msg: 'Scuccessfully', statistic: { balance: 19439706, recharged_total: 369188080 } }
      };
    });
    const provider = providerFor(get as XenaAxiosTransport['get'], { sendTokenCookie: true, timezoneOffsetMinutes: -180 });

    const result = await provider.getBalance({ token: 'xena-secret-token' });

    expect(result).toEqual({ ok: true, balance: 19439706 });
    expect(calledPath).toBe('agency/to-user/listStatistic');
    expect(requestConfig?.params).toEqual({ timezoneOffset: -180 });
    expect(requestConfig?.headers?.Authorization).toBe('Bearer xena-secret-token');
    expect(requestConfig?.headers?.Cookie).toBe('Admin-Token=xena-secret-token');
    expect(JSON.stringify(requestConfig)).not.toContain('client-api-key');
    expect(requestConfig?.headers).not.toHaveProperty('Istoken');
  });

  it('normalizes a digits-only string balance to a number', async () => {
    const provider = providerFor(
      jest.fn(async () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: { code: 200, statistic: { balance: '19439706' } }
      })) as XenaAxiosTransport['get']
    );

    await expect(provider.getBalance({ token: 'xena-secret-token' })).resolves.toEqual({ ok: true, balance: 19439706 });
  });

  it.each([
    ['negative', -1],
    ['decimal', 1.5],
    ['unsafe integer', Number.MAX_SAFE_INTEGER + 1],
    ['empty string', ''],
    ['non-numeric string', 'abc']
  ])('rejects malformed %s balance values', async (_label, balance) => {
    const provider = providerFor(
      jest.fn(async () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: { code: 200, statistic: { balance } }
      })) as XenaAxiosTransport['get']
    );

    await expect(provider.getBalance({ token: 'xena-secret-token' })).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_BALANCE_CONTRACT_CHANGED
    });
  });

  it('maps missing statistic and missing balance to contract changed', async () => {
    const missingStatistic = providerFor(
      jest.fn(async () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: { code: 200, msg: 'Scuccessfully' }
      })) as XenaAxiosTransport['get']
    );
    const missingBalance = providerFor(
      jest.fn(async () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: { code: 200, statistic: { recharged_total: 369188080 } }
      })) as XenaAxiosTransport['get']
    );

    await expect(missingStatistic.getBalance({ token: 'xena-secret-token' })).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_BALANCE_CONTRACT_CHANGED
    });
    await expect(missingBalance.getBalance({ token: 'xena-secret-token' })).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_BALANCE_CONTRACT_CHANGED
    });
  });

  it('maps upstream auth rejection to reauthentication required', async () => {
    const provider = providerFor(
      jest.fn(async () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: { code: 401, msg: 'unauthorized' }
      })) as XenaAxiosTransport['get']
    );

    await expect(provider.getBalance({ token: 'xena-secret-token' })).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_REAUTHENTICATION_REQUIRED,
      reauthenticationRequired: true
    });
  });

  it('maps network failure to the safe upstream balance error', async () => {
    const provider = providerFor(
      jest.fn(async () => {
        throw new Error('socket failure with sensitive raw body');
      }) as XenaAxiosTransport['get']
    );

    await expect(provider.getBalance({ token: 'xena-secret-token' })).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_BALANCE_UPSTREAM_ERROR,
      errorMessage: 'Xena could not retrieve the current balance.'
    });
  });

  it('does not log balance values, tokens, cookies, authorization values, or raw statistic data', async () => {
    const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const provider = providerFor(
      jest.fn(async () => ({
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
        request: {
          getHeaders: () => ({
            Authorization: 'Bearer xena-secret-token',
            Cookie: 'Admin-Token=xena-secret-token',
            'User-Agent': 'safe-user-agent'
          })
        },
        data: {
          code: 200,
          msg: 'Scuccessfully',
          statistic: {
            balance: 19439706,
            recharged_total: 369188080,
            receive_recharge_limit: 10000000
          }
        }
      })) as XenaAxiosTransport['get'],
      { sendTokenCookie: true }
    );

    try {
      await provider.getBalance({ token: 'xena-secret-token' });
      const logged = JSON.stringify(infoSpy.mock.calls);
      expect(logged).not.toContain('xena-secret-token');
      expect(logged).not.toContain('Admin-Token=');
      expect(logged).not.toContain('Bearer ');
      expect(logged).not.toContain('19439706');
      expect(logged).not.toContain('369188080');
      expect(logged).not.toContain('receive_recharge_limit');
      expect(logged).toContain('"hasTimezoneOffset":true');
      expect(logged).toContain('"hasBalance":true');
      expect(logged).toContain('"balanceType":"number"');
    } finally {
      infoSpy.mockRestore();
    }
  });

  it('marks the connection reauthentication_required when the balance token is rejected', async () => {
    const provider = new MockXenaProvider();
    jest.spyOn(provider, 'getBalance').mockResolvedValue({
      ok: false,
      errorCode: ErrorCodes.XENA_REAUTHENTICATION_REQUIRED,
      errorMessage: 'Reconnect the Xena agency account.',
      errorStatusCode: 409,
      reauthenticationRequired: true
    });
    const ctx = await startTestApp(provider);

    try {
      const { apiKey } = await createClient();
      const connectionId = await createConnectedConnection(ctx.app, apiKey);

      const response = await request(ctx.app).get(`/v1/connections/${connectionId}/balance`).set(auth(apiKey)).expect(409);
      expect(response.body.error.code).toBe(ErrorCodes.XENA_REAUTHENTICATION_REQUIRED);

      const connection = await XenaConnectionModel.findOne({ publicId: connectionId }).lean();
      expect(connection?.status).toBe('reauthentication_required');
    } finally {
      await ctx.stop();
    }
  });
});
