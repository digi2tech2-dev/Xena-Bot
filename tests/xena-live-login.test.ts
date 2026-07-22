import { jest } from '@jest/globals';
import request from 'supertest';
import { logger } from '../src/config/logger.js';
import { XenaConnectionModel } from '../src/models/xena-connection.model.js';
import { XenaHttpResponse, XenaAxiosTransport, XenaHttpClient, XenaRequestOptions } from '../src/providers/xena.client.js';
import { LiveXenaProvider, XenaProviderHttpClient } from '../src/providers/xena.provider.js';
import {
  XenaBalanceInput,
  XenaBalanceResult,
  XenaChallengeInput,
  XenaChallengeResult,
  XenaProvider,
  XenaRechargeInput,
  XenaRechargeResult,
  XenaTargetProfileInput,
  XenaTargetProfileResult,
  XenaVerifyInput,
  XenaVerifyResult
} from '../src/providers/xena.types.js';
import { ErrorCodes } from '../src/utils/errors.js';
import { auth, clearDatabase, createClient, startTestApp } from './test-utils.js';

jest.setTimeout(30_000);

function loginResponse(data: unknown, status = 201): XenaHttpResponse {
  return {
    data,
    status,
    contentType: 'application/json',
    url: new URL('https://agency.xenalive.me/api/login')
  };
}

class RecordingLoginClient implements XenaProviderHttpClient {
  calls: Array<{ path: string; body: unknown; tokenOrOptions?: string | XenaRequestOptions }> = [];

  constructor(private readonly response: XenaHttpResponse) {}

  async post(path: string, body: unknown, tokenOrOptions?: string | XenaRequestOptions): Promise<unknown> {
    this.calls.push({ path, body, tokenOrOptions });
    return this.response.data;
  }

  async postWithMeta(path: string, body: unknown, tokenOrOptions?: string | XenaRequestOptions): Promise<XenaHttpResponse> {
    this.calls.push({ path, body, tokenOrOptions });
    return this.response;
  }
}

class ServiceLoginProvider implements XenaProvider {
  verifyInputs: XenaVerifyInput[] = [];

  constructor(private readonly result: XenaVerifyResult) {}

  async createChallenge(_input: XenaChallengeInput): Promise<XenaChallengeResult> {
    void _input;
    return {
      uuid: 'upstream-uuid-from-challenge',
      expiresAt: new Date(Date.now() + 60_000)
    };
  }

  async verifyLogin(input: XenaVerifyInput): Promise<XenaVerifyResult> {
    this.verifyInputs.push(input);
    return this.result;
  }

  async getTargetProfile(_input: XenaTargetProfileInput): Promise<XenaTargetProfileResult> {
    void _input;
    return { ok: false };
  }

  async getBalance(_input: XenaBalanceInput): Promise<XenaBalanceResult> {
    void _input;
    return { ok: false };
  }

  async recharge(_input: XenaRechargeInput): Promise<XenaRechargeResult> {
    void _input;
    return { status: 'failed' };
  }
}

class ChallengeThenLiveLoginProvider implements XenaProvider {
  private readonly liveProvider: LiveXenaProvider;

  constructor(client: XenaProviderHttpClient) {
    this.liveProvider = new LiveXenaProvider(client, true);
  }

  async createChallenge(_input: XenaChallengeInput): Promise<XenaChallengeResult> {
    void _input;
    return {
      uuid: 'upstream-uuid-from-challenge',
      expiresAt: new Date(Date.now() + 60_000)
    };
  }

  async verifyLogin(input: XenaVerifyInput): Promise<XenaVerifyResult> {
    return this.liveProvider.verifyLogin(input);
  }

  async getTargetProfile(_input: XenaTargetProfileInput): Promise<XenaTargetProfileResult> {
    void _input;
    return { ok: false };
  }

  async getBalance(_input: XenaBalanceInput): Promise<XenaBalanceResult> {
    void _input;
    return { ok: false };
  }

  async recharge(_input: XenaRechargeInput): Promise<XenaRechargeResult> {
    void _input;
    return { status: 'failed' };
  }
}

describe('live Xena login flow', () => {
  it('sends the verified login payload and no local fields', async () => {
    const client = new RecordingLoginClient(
      loginResponse({
        code: 200,
        msg: 'Scuccessfully',
        token: 'validated-live-token'
      })
    );
    const provider = new LiveXenaProvider(client, true);

    await provider.verifyLogin({
      username: 'agency@example.test',
      password: 'pw-secret',
      uuid: 'upstream-uuid',
      code: '2468'
    });

    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]?.path).toBe('login');
    expect(client.calls[0]?.body).toEqual({
      username: 'agency@example.test',
      password: 'pw-secret',
      code: '2468',
      uuid: 'upstream-uuid',
      deviceToken: '',
      deviceMsg: ''
    });
    expect(Object.values(client.calls[0]?.body as Record<string, unknown>).every((value) => typeof value === 'string')).toBe(true);
    expect(client.calls[0]?.tokenOrOptions).toEqual({
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json;charset=UTF-8',
        Istoken: 'false',
        Origin: 'https://agency.xenalive.me',
        Referer: 'https://agency.xenalive.me/login?redirect=%2Findex',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });
    expect(Object.keys(client.calls[0]?.body as Record<string, unknown>)).not.toEqual(
      expect.arrayContaining(['connectionId', 'clientId', 'displayName', 'requestId', 'apiKey'])
    );
  });

  it('sends capture-proven headers and no Authorization or cookies through the HTTP client', async () => {
    let requestConfig: { headers?: Record<string, string> } | undefined;
    const transport: XenaAxiosTransport = {
      post: jest.fn(async (_path: string, _body: unknown, config?: { headers?: Record<string, string> }) => {
        requestConfig = config;
        return {
          status: 201,
          headers: { 'content-type': 'application/json' },
          data: { code: 200, msg: 'Scuccessfully', token: 'validated-live-token' }
        };
      })
    } as XenaAxiosTransport;
    const provider = new LiveXenaProvider(new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport }), true);

    await provider.verifyLogin({
      username: 'agency@example.test',
      password: 'pw-secret',
      uuid: 'upstream-uuid',
      code: '2468'
    });

    expect(requestConfig?.headers?.Istoken).toBe('false');
    expect(requestConfig?.headers?.Accept).toBe('application/json, text/plain, */*');
    expect(requestConfig?.headers?.['Content-Type']).toBe('application/json;charset=UTF-8');
    expect(requestConfig?.headers?.Origin).toBe('https://agency.xenalive.me');
    expect(requestConfig?.headers?.Referer).toBe('https://agency.xenalive.me/login?redirect=%2Findex');
    expect(requestConfig?.headers?.['Accept-Language']).toBe('en-US,en;q=0.9');
    expect(requestConfig?.headers?.['User-Agent']).toBeTruthy();
    expect(requestConfig?.headers?.Authorization).toBeUndefined();
    expect(requestConfig?.headers?.Cookie).toBeUndefined();
  });

  it('preserves endpoint headers after shared Axios default-header merging', async () => {
    let requestConfig: { headers?: Record<string, string> } | undefined;
    const transport: XenaAxiosTransport = {
      post: jest.fn(async (_path: string, _body: unknown, config?: { headers?: Record<string, string> }) => {
        requestConfig = config;
        return {
          status: 201,
          headers: { 'content-type': 'application/json' },
          data: { code: 200, msg: 'Scuccessfully', token: 'validated-live-token' }
        };
      })
    } as XenaAxiosTransport;
    const client = new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport });

    await client.postWithMeta('login', { username: 'u', password: 'p', code: 'c', uuid: 'id', deviceToken: '', deviceMsg: '' }, {
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json;charset=UTF-8',
        Istoken: 'false',
        Origin: 'https://agency.xenalive.me',
        Referer: 'https://agency.xenalive.me/login?redirect=%2Findex',
        'Accept-Language': 'en-US,en;q=0.9'
      }
    });

    expect(requestConfig?.headers).toMatchObject({
      Accept: 'application/json, text/plain, */*',
      'Content-Type': 'application/json;charset=UTF-8',
      Istoken: 'false',
      Origin: 'https://agency.xenalive.me',
      Referer: 'https://agency.xenalive.me/login?redirect=%2Findex',
      'Accept-Language': 'en-US,en;q=0.9'
    });
    expect(requestConfig?.headers?.['User-Agent']).toBeTruthy();
  });

  it('logs actual outgoing header presence from the Node request when available', async () => {
    const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const transport: XenaAxiosTransport = {
      post: jest.fn(async () => ({
        status: 201,
        headers: { 'content-type': 'application/json' },
        request: {
          getHeaders: () => ({
            Accept: 'application/json, text/plain, */*',
            'Content-Type': 'application/json;charset=UTF-8',
            Istoken: 'false',
            Origin: 'https://agency.xenalive.me',
            Referer: 'https://agency.xenalive.me/login?redirect=%2Findex',
            'Accept-Language': 'en-US,en;q=0.9',
            'User-Agent': 'safe-test-agent'
          })
        },
        data: { code: 200, msg: 'Scuccessfully', token: 'validated-live-token' }
      }))
    } as XenaAxiosTransport;
    const client = new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport });

    try {
      await client.postWithMeta('login', { username: 'u', password: 'p', code: 'c', uuid: 'id', deviceToken: '', deviceMsg: '' });
      const headerLog = infoSpy.mock.calls.find((call) => call[1] === 'xena outgoing header metadata')?.[0] as Record<string, unknown>;
      expect(headerLog).toMatchObject({
        pathname: '/api/login',
        hasAccept: true,
        hasContentType: true,
        hasIstoken: true,
        istokenValue: 'false',
        hasOrigin: true,
        hasReferer: true,
        hasAcceptLanguage: true,
        hasUserAgent: true,
        hasAuthorization: false,
        hasCookie: false
      });
      expect(JSON.stringify(headerLog)).not.toContain('safe-test-agent');
    } finally {
      infoSpy.mockRestore();
    }
  });

  it('extracts the token from the verified success envelope', async () => {
    const provider = new LiveXenaProvider(
      new RecordingLoginClient(
        loginResponse({
          code: 200,
          msg: 'Scuccessfully',
          token: 'validated-live-token'
        })
      ),
      true
    );

    await expect(
      provider.verifyLogin({ username: 'agency@example.test', password: 'pw-secret', uuid: 'upstream-uuid', code: '2468' })
    ).resolves.toMatchObject({
      ok: true,
      token: 'validated-live-token'
    });
  });

  it('rejects an empty token', async () => {
    const provider = new LiveXenaProvider(new RecordingLoginClient(loginResponse({ code: 200, msg: 'Scuccessfully', token: '' })), true);

    await expect(
      provider.verifyLogin({ username: 'agency@example.test', password: 'pw-secret', uuid: 'upstream-uuid', code: '2468' })
    ).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_LOGIN_CONTRACT_CHANGED
    });
  });

  it('rejects a missing token', async () => {
    const provider = new LiveXenaProvider(new RecordingLoginClient(loginResponse({ code: 200, msg: 'Scuccessfully' })), true);

    await expect(
      provider.verifyLogin({ username: 'agency@example.test', password: 'pw-secret', uuid: 'upstream-uuid', code: '2468' })
    ).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_LOGIN_CONTRACT_CHANGED
    });
  });

  it('rejects data.token because it is not the verified login contract', async () => {
    const provider = new LiveXenaProvider(
      new RecordingLoginClient(loginResponse({ code: 200, msg: 'Scuccessfully', data: { token: 'wrong-location-token' } })),
      true
    );

    await expect(
      provider.verifyLogin({ username: 'agency@example.test', password: 'pw-secret', uuid: 'upstream-uuid', code: '2468' })
    ).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_LOGIN_CONTRACT_CHANGED
    });
  });

  it('rejects HTTP 201 with code other than 200', async () => {
    const provider = new LiveXenaProvider(new RecordingLoginClient(loginResponse({ code: 500, msg: 'Rejected', token: 'ignored-token' })), true);

    await expect(
      provider.verifyLogin({ username: 'agency@example.test', password: 'pw-secret', uuid: 'upstream-uuid', code: '2468' })
    ).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_LOGIN_REJECTED
    });
  });

  it('normalizes HTTP 500 JSON login errors safely', async () => {
    const provider = new LiveXenaProvider(
      new RecordingLoginClient(loginResponse({ code: 500, msg: 'Temporary upstream failure', data: null }, 500)),
      true
    );

    await expect(
      provider.verifyLogin({ username: 'agency@example.test', password: 'pw-secret', uuid: 'upstream-uuid', code: '2468' })
    ).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_LOGIN_UPSTREAM_ERROR,
      errorStatusCode: 502,
      errorMessage: 'Temporary upstream failure'
    });
  });

  it('maps invalid-code responses', async () => {
    const provider = new LiveXenaProvider(
      new RecordingLoginClient(loginResponse({ code: 400, msg: 'Invalid verification code', data: null })),
      true
    );

    await expect(
      provider.verifyLogin({ username: 'agency@example.test', password: 'pw-secret', uuid: 'upstream-uuid', code: '0000' })
    ).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_INVALID_VERIFICATION_CODE,
      errorStatusCode: 409
    });
  });

  it('maps expired-challenge responses', async () => {
    const provider = new LiveXenaProvider(new RecordingLoginClient(loginResponse({ code: 410, msg: 'captcha expired', data: null })), true);

    await expect(
      provider.verifyLogin({ username: 'agency@example.test', password: 'pw-secret', uuid: 'upstream-uuid', code: '2468' })
    ).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_CHALLENGE_EXPIRED,
      errorStatusCode: 409
    });
  });

  it('rejects HTML login responses', async () => {
    const transport: XenaAxiosTransport = {
      post: jest.fn(async () => ({
        status: 500,
        headers: { 'content-type': 'text/html' },
        data: '<html></html>'
      }))
    } as XenaAxiosTransport;
    const client = new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport });

    await expect(client.postWithMeta('login', { username: 'agency@example.test', password: 'pw-secret' })).rejects.toMatchObject({
      code: ErrorCodes.XENA_UPSTREAM_UNEXPECTED_RESPONSE
    });
  });

  it('rejects malformed login responses', async () => {
    const provider = new LiveXenaProvider(new RecordingLoginClient(loginResponse('{bad json')), true);

    await expect(
      provider.verifyLogin({ username: 'agency@example.test', password: 'pw-secret', uuid: 'upstream-uuid', code: '2468' })
    ).resolves.toMatchObject({
      ok: false,
      errorCode: ErrorCodes.XENA_LOGIN_CONTRACT_CHANGED
    });
  });

  it('normalizes login timeouts', async () => {
    const transport: XenaAxiosTransport = {
      post: jest.fn(async () => {
        throw { isAxiosError: true, code: 'ECONNABORTED', message: 'timeout of 15000ms exceeded' };
      })
    } as XenaAxiosTransport;
    const client = new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport });

    await expect(client.postWithMeta('login', { username: 'agency@example.test', password: 'pw-secret' })).rejects.toMatchObject({
      code: ErrorCodes.XENA_UPSTREAM_TIMEOUT,
      statusCode: 504
    });
  });

  it('uses the pending challenge uuid and manually submitted code', async () => {
    const provider = new ServiceLoginProvider({ ok: false, errorCode: ErrorCodes.XENA_INVALID_VERIFICATION_CODE, errorMessage: 'Rejected.', errorStatusCode: 409 });
    const ctx = await startTestApp(provider);
    try {
      await clearDatabase();
      const { apiKey } = await createClient();
      const challenge = await request(ctx.app)
        .post('/v1/connections/challenge')
        .set(auth(apiKey))
        .send({ displayName: 'Main agency account', username: 'agency@example.test', password: 'pw-secret' })
        .expect(200);

      await request(ctx.app)
        .post('/v1/connections/verify')
        .set(auth(apiKey))
        .send({ connectionId: challenge.body.data.connectionId, code: '2468' })
        .expect(409);

      expect(provider.verifyInputs[0]).toMatchObject({
        uuid: 'upstream-uuid-from-challenge',
        code: '2468',
        username: 'agency@example.test',
        password: 'pw-secret'
      });
    } finally {
      await ctx.stop();
    }
  });

  it('failed login does not mark connected or store a token', async () => {
    const provider = new ServiceLoginProvider({
      ok: false,
      errorCode: ErrorCodes.XENA_LOGIN_UPSTREAM_ERROR,
      errorMessage: 'Xena could not complete the login request.',
      errorStatusCode: 502
    });
    const ctx = await startTestApp(provider);
    try {
      await clearDatabase();
      const { apiKey } = await createClient();
      const challenge = await request(ctx.app)
        .post('/v1/connections/challenge')
        .set(auth(apiKey))
        .send({ displayName: 'Main agency account', username: 'agency@example.test', password: 'pw-secret' })
        .expect(200);

      await request(ctx.app)
        .post('/v1/connections/verify')
        .set(auth(apiKey))
        .send({ connectionId: challenge.body.data.connectionId, code: '2468' })
        .expect(502);

      const connection = await XenaConnectionModel.findOne({ publicId: challenge.body.data.connectionId });
      expect(connection?.status).toBe('verification_required');
      expect(connection?.tokenEncrypted).toBeUndefined();
      expect(connection?.pendingChallenge).toBeDefined();
    } finally {
      await ctx.stop();
    }
  });

  it('does not expose raw upstream TypeError messages to API consumers', async () => {
    const provider = new ChallengeThenLiveLoginProvider(
      new RecordingLoginClient(
        loginResponse(
          {
            code: 500,
            msg: "TypeError: Cannot read properties of undefined (reading 'split')"
          },
          500
        )
      )
    );
    const ctx = await startTestApp(provider);
    try {
      await clearDatabase();
      const { apiKey } = await createClient();
      const challenge = await request(ctx.app)
        .post('/v1/connections/challenge')
        .set(auth(apiKey))
        .send({ displayName: 'Main agency account', username: 'agency@example.test', password: 'pw-secret' })
        .expect(200);

      const response = await request(ctx.app)
        .post('/v1/connections/verify')
        .set(auth(apiKey))
        .send({ connectionId: challenge.body.data.connectionId, code: '2468' })
        .expect(502);

      expect(response.body.error.code).toBe(ErrorCodes.XENA_LOGIN_UPSTREAM_ERROR);
      expect(response.body.error.message).toBe('Xena could not complete the login request.');
      expect(JSON.stringify(response.body)).not.toContain('TypeError');
      expect(JSON.stringify(response.body)).not.toContain('split');
    } finally {
      await ctx.stop();
    }
  });

  it('successful top-level login token is encrypted and clears pendingChallenge', async () => {
    const provider = new ChallengeThenLiveLoginProvider(
      new RecordingLoginClient(
        loginResponse({
          code: 200,
          msg: 'Scuccessfully',
          token: 'validated-live-token'
        })
      )
    );
    const ctx = await startTestApp(provider);
    try {
      await clearDatabase();
      const { apiKey } = await createClient();
      const challenge = await request(ctx.app)
        .post('/v1/connections/challenge')
        .set(auth(apiKey))
        .send({ displayName: 'Main agency account', username: 'agency@example.test', password: 'pw-secret' })
        .expect(200);

      const verified = await request(ctx.app)
        .post('/v1/connections/verify')
        .set(auth(apiKey))
        .send({ connectionId: challenge.body.data.connectionId, code: '2468' })
        .expect(200);

      expect(JSON.stringify(verified.body)).not.toContain('validated-live-token');
      const connection = await XenaConnectionModel.findOne({ publicId: challenge.body.data.connectionId });
      expect(connection?.status).toBe('connected');
      expect(connection?.pendingChallenge).toBeUndefined();
      expect(connection?.tokenEncrypted).toBeDefined();
      expect(connection?.tokenEncrypted).not.toContain('validated-live-token');
    } finally {
      await ctx.stop();
    }
  });

  it('does not put login secrets in diagnostics logs', async () => {
    const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const provider = new LiveXenaProvider(
      new RecordingLoginClient(
        loginResponse({
          code: 200,
          msg: 'Scuccessfully',
          token: 'validated-live-token'
        })
      ),
      true
    );

    try {
      await provider.verifyLogin({
        username: 'agency@example.test',
        password: 'pw-secret',
        uuid: 'upstream-uuid',
        code: '2468'
      });
      const logged = JSON.stringify(infoSpy.mock.calls);
      expect(logged).toContain('/api/login');
      expect(logged).toContain('token');
      expect(logged).not.toContain('agency@example.test');
      expect(logged).not.toContain('pw-secret');
      expect(logged).not.toContain('2468');
      expect(logged).not.toContain('upstream-uuid');
      expect(logged).not.toContain('validated-live-token');
    } finally {
      infoSpy.mockRestore();
    }
  });
});
