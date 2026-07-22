import { jest } from '@jest/globals';
import request from 'supertest';
import { logger } from '../src/config/logger.js';
import { XenaHttpClient, XenaAxiosTransport } from '../src/providers/xena.client.js';
import { LiveXenaProvider } from '../src/providers/xena.provider.js';
import { ErrorCodes } from '../src/utils/errors.js';
import { auth, clearDatabase, createClient, createConnectedConnection, startTestApp } from './test-utils.js';

jest.setTimeout(30_000);

describe('target profile API', () => {
  let ctx: Awaited<ReturnType<typeof startTestApp>>;

  beforeAll(async () => {
    ctx = await startTestApp();
  });

  afterAll(async () => {
    await ctx.stop();
  });

  beforeEach(async () => {
    await clearDatabase();
    ctx.provider.profileCalls = 0;
    ctx.provider.rechargeCalls = 0;
  });

  it('lets a valid client retrieve a sanitized target profile', async () => {
    const { apiKey } = await createClient();
    const connectionId = await createConnectedConnection(ctx.app, apiKey);

    const response = await request(ctx.app).get(`/v1/connections/${connectionId}/users/36835177`).set(auth(apiKey)).expect(200);

    expect(response.body.data).toEqual({
      uid: '36835177',
      nickname: 'Mock user 36835177',
      avatar: null,
      country: 'EG',
      valid: true
    });
    expect(JSON.stringify(response.body)).not.toContain('mock-token');
    expect(JSON.stringify(response.body)).not.toContain('Admin-Token');
    expect(ctx.provider.profileCalls).toBe(1);
  });

  it('rejects invalid UID path values', async () => {
    const { apiKey } = await createClient();
    const connectionId = await createConnectedConnection(ctx.app, apiKey);

    await request(ctx.app).get(`/v1/connections/${connectionId}/users/../bad`).set(auth(apiKey)).expect(404);
    await request(ctx.app).get(`/v1/connections/${connectionId}/users/not-a-uid`).set(auth(apiKey)).expect(400);
  });

  it('maps missing target users to TARGET_USER_NOT_FOUND', async () => {
    const { apiKey } = await createClient();
    const connectionId = await createConnectedConnection(ctx.app, apiKey);

    const response = await request(ctx.app).get(`/v1/connections/${connectionId}/users/0000000`).set(auth(apiKey)).expect(404);

    expect(response.body.error.code).toBe(ErrorCodes.TARGET_USER_NOT_FOUND);
    expect(response.body.error.message).toBe('The target Xena user was not found.');
  });

  it('does not let one client use another client connection', async () => {
    const first = await createClient('First Client');
    const second = await createClient('Second Client');
    const connectionId = await createConnectedConnection(ctx.app, first.apiKey);

    await request(ctx.app).get(`/v1/connections/${connectionId}/users/36835177`).set(auth(second.apiKey)).expect(404);
  });

  it('rejects disconnected connections', async () => {
    const { apiKey } = await createClient();
    const challenge = await request(ctx.app)
      .post('/v1/connections/challenge')
      .set(auth(apiKey))
      .send({ displayName: 'Main agency account', username: 'agency@example.test', password: 'pw-secret' })
      .expect(200);

    const response = await request(ctx.app)
      .get(`/v1/connections/${challenge.body.data.connectionId}/users/36835177`)
      .set(auth(apiKey))
      .expect(409);

    expect(response.body.error.code).toBe(ErrorCodes.CONNECTION_NOT_CONNECTED);
  });

  it('marks the connection reauthentication_required when profile auth is expired', async () => {
    const { apiKey } = await createClient();
    const connectionId = await createConnectedConnection(ctx.app, apiKey);

    const response = await request(ctx.app).get(`/v1/connections/${connectionId}/users/8888888`).set(auth(apiKey)).expect(409);

    expect(response.body.error.code).toBe(ErrorCodes.XENA_REAUTHENTICATION_REQUIRED);

    const connection = await request(ctx.app).get(`/v1/connections/${connectionId}`).set(auth(apiKey)).expect(200);
    expect(connection.body.data.status).toBe('reauthentication_required');
  });
});

describe('live provider target profile', () => {
  it('parses the verified live profile response and calls the correct upstream URL with auth', async () => {
    let calledPath = '';
    let requestConfig: { headers?: Record<string, string> } | undefined;
    const transport: XenaAxiosTransport = {
      get: jest.fn(async (path: string, config?: { headers?: Record<string, string> }) => {
        calledPath = path;
        requestConfig = config;
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          data: {
            code: 200,
            msg: 'Scuccessfully',
            data: {
              success: true,
              uid: 36835177,
              nickName: 'Safe nickname',
              avatar: 'https://example.test/avatar.png',
              country: 'EG',
              gender: 'private-extra-field',
              region: { name: 'private-extra-region' },
              rawSensitive: 'must-not-return'
            }
          }
        };
      }),
      post: jest.fn()
    } as XenaAxiosTransport;
    const provider = new LiveXenaProvider(new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport, sendTokenCookie: true }), true);

    const result = await provider.getTargetProfile({ token: 'xena-secret-token', uid: '36835177' });

    expect(calledPath).toBe('agency/to-user/profile/36835177');
    expect(requestConfig?.headers?.Authorization).toBe('Bearer xena-secret-token');
    expect(requestConfig?.headers?.Cookie).toBe('Admin-Token=xena-secret-token');
    expect(result.profile).toEqual({
      uid: '36835177',
      nickname: 'Safe nickname',
      avatar: 'https://example.test/avatar.png',
      country: 'EG',
      valid: true
    });
    expect(JSON.stringify(result)).not.toContain('rawSensitive');
    expect(JSON.stringify(result)).not.toContain('gender');
    expect(JSON.stringify(result)).not.toContain('region');
    expect(JSON.stringify(result)).not.toContain('private-extra-field');
  });

  it('does not require old recharge-history profile field names', async () => {
    const transport: XenaAxiosTransport = {
      get: jest.fn(async () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: {
          code: 200,
          msg: 'Scuccessfully',
          data: {
            success: true,
            uid: '36835177',
            nickName: 'Safe nickname',
            avatar: null,
            country: null
          }
        }
      })),
      post: jest.fn()
    } as XenaAxiosTransport;
    const provider = new LiveXenaProvider(new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport }), true);

    await expect(provider.getTargetProfile({ token: 'xena-secret-token', uid: '36835177' })).resolves.toMatchObject({
      ok: true,
      profile: {
        uid: '36835177',
        nickname: 'Safe nickname',
        avatar: null,
        country: null,
        valid: true
      }
    });
  });

  it('logs targetFound true for the verified live profile contract without field values', async () => {
    const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const transport: XenaAxiosTransport = {
      get: jest.fn(async () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: {
          code: 200,
          msg: 'Scuccessfully',
          data: {
            success: true,
            uid: 36835177,
            nickName: 'Safe nickname',
            avatar: 'avatar-value',
            country: 'EG',
            gender: 'private-extra-field',
            region: 'private-extra-region'
          }
        }
      })),
      post: jest.fn()
    } as XenaAxiosTransport;
    const provider = new LiveXenaProvider(new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport }), true);

    try {
      await provider.getTargetProfile({ token: 'xena-secret-token', uid: '36835177' });
      const diagnosticCall = infoSpy.mock.calls.find((call) => call[1] === 'xena profile response metadata');
      expect(diagnosticCall?.[0]).toMatchObject({
        upstreamCode: 200,
        hasProfile: true,
        profileFieldNames: ['success', 'uid', 'nickName', 'avatar', 'country', 'gender', 'region'],
        targetFound: true
      });
      const logged = JSON.stringify(infoSpy.mock.calls);
      expect(logged).not.toContain('Safe nickname');
      expect(logged).not.toContain('avatar-value');
      expect(logged).not.toContain('private-extra-field');
      expect(logged).not.toContain('private-extra-region');
    } finally {
      infoSpy.mockRestore();
    }
  });

  it('rejects malformed upstream profile responses safely', async () => {
    const transport: XenaAxiosTransport = {
      get: jest.fn(async () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: { code: 200, data: { success: true, nickName: 'Missing UID' } }
      })),
      post: jest.fn()
    } as XenaAxiosTransport;
    const provider = new LiveXenaProvider(new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport }), true);

    await expect(provider.getTargetProfile({ token: 'xena-secret-token', uid: '36835177' })).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_PROFILE_CONTRACT_CHANGED
    });
  });

  it('maps expired upstream authentication to reauthentication', async () => {
    const transport: XenaAxiosTransport = {
      get: jest.fn(async () => ({
        status: 401,
        headers: { 'content-type': 'application/json' },
        data: { code: 401, msg: 'unauthorized' }
      })),
      post: jest.fn()
    } as XenaAxiosTransport;
    const provider = new LiveXenaProvider(new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport }), true);

    await expect(provider.getTargetProfile({ token: 'xena-secret-token', uid: '36835177' })).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_REAUTHENTICATION_REQUIRED,
      reauthenticationRequired: true
    });
  });

  it('does not log tokens, cookies, credentials, or the full profile object', async () => {
    const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const transport: XenaAxiosTransport = {
      get: jest.fn(async () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        request: {
          getHeaders: () => ({
            Authorization: 'Bearer xena-secret-token',
            Cookie: 'Admin-Token=xena-secret-token',
            Accept: 'application/json'
          })
        },
        data: {
          code: 200,
          msg: 'Scuccessfully',
          data: {
            success: true,
            uid: 36835177,
            nickName: 'Full Profile Name',
            avatar: 'avatar-value',
            country: 'EG',
            gender: 'private-extra-field',
            region: 'private-extra-region'
          }
        }
      })),
      post: jest.fn()
    } as XenaAxiosTransport;
    const provider = new LiveXenaProvider(new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport, sendTokenCookie: true }), true);

    try {
      await provider.getTargetProfile({ token: 'xena-secret-token', uid: '36835177' });
      const logged = JSON.stringify(infoSpy.mock.calls);
      expect(logged).not.toContain('xena-secret-token');
      expect(logged).not.toContain('Admin-Token=');
      expect(logged).not.toContain('Full Profile Name');
      expect(logged).not.toContain('avatar-value');
      expect(logged).not.toContain('private-extra-field');
      expect(logged).not.toContain('private-extra-region');
    } finally {
      infoSpy.mockRestore();
    }
  });
});
