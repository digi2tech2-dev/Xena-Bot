import { jest } from '@jest/globals';
import request from 'supertest';
import { logger } from '../src/config/logger.js';
import { XenaConnectionModel } from '../src/models/xena-connection.model.js';
import { MockXenaProvider } from '../src/providers/mock-xena.provider.js';
import { LiveXenaProvider, createXenaProvider, XenaProviderHttpClient } from '../src/providers/xena.provider.js';
import { XenaAxiosTransport, XenaHttpClient } from '../src/providers/xena.client.js';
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
import { AppError, ErrorCodes } from '../src/utils/errors.js';
import { auth, clearDatabase, createClient, startTestApp } from './test-utils.js';

function liveProviderWith(payload: unknown): LiveXenaProvider {
  const client: XenaProviderHttpClient = {
    post: jest.fn(async () => payload)
  };
  return new LiveXenaProvider(client, true);
}

jest.setTimeout(30_000);

describe('live Xena challenge flow', () => {
  it('selects the live provider only when live mode is explicitly enabled', () => {
    expect(createXenaProvider({ providerMode: 'live', liveEnabled: true })).toBeInstanceOf(LiveXenaProvider);
  });

  it('selects the mock provider in mock mode', () => {
    expect(createXenaProvider({ providerMode: 'mock', liveEnabled: false })).toBeInstanceOf(MockXenaProvider);
  });

  it('does not silently fall back to mock when live mode is disabled', () => {
    expect(() => createXenaProvider({ providerMode: 'live', liveEnabled: false })).toThrow('Live Xena mode is disabled.');
  });

  it('builds the expected challenge URL without duplicating /api', () => {
    const client = new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport: { post: jest.fn() } as XenaAxiosTransport });

    expect(client.getFinalUrl('messageCaptcha').toString()).toBe('https://agency.xenalive.me/api/messageCaptcha');
    expect(() => client.getFinalUrl('/api/messageCaptcha')).toThrow('Invalid Xena upstream URL configuration.');
  });

  it('accepts the verified challenge success contract', async () => {
    const provider = liveProviderWith({
      code: 200,
      msg: 'successfully',
      data: { success: true, uuid: 'upstream-uuid', ttl: 60 }
    });

    const result = await provider.createChallenge({
      username: 'agency@example.test',
      password: 'pw-secret'
    });

    expect(result.uuid).toBe('upstream-uuid');
    expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('rejects HTTP 200 success=false challenge responses', async () => {
    const provider = liveProviderWith({ success: false });

    await expect(provider.createChallenge({ username: 'agency@example.test', password: 'pw-secret' })).rejects.toMatchObject({
      code: ErrorCodes.XENA_CHALLENGE_REJECTED,
      statusCode: 400
    });
  });

  it('rejects challenge responses missing uuid', async () => {
    const provider = liveProviderWith({ success: true, ttl: 60 });

    await expect(provider.createChallenge({ username: 'agency@example.test', password: 'pw-secret' })).rejects.toMatchObject({
      code: ErrorCodes.XENA_CONTRACT_CHANGED,
      statusCode: 502
    });
  });

  it('rejects challenge responses with empty uuid', async () => {
    const provider = liveProviderWith({ success: true, uuid: '', ttl: 60 });

    await expect(provider.createChallenge({ username: 'agency@example.test', password: 'pw-secret' })).rejects.toMatchObject({
      code: ErrorCodes.XENA_CONTRACT_CHANGED,
      statusCode: 502
    });
  });

  it('rejects upstream HTML responses', async () => {
    const transport: XenaAxiosTransport = {
      post: jest.fn(async () => ({
        status: 200,
        headers: { 'content-type': 'text/html' },
        data: '<!DOCTYPE html><html></html>'
      }))
    } as XenaAxiosTransport;
    const client = new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport });

    await expect(client.post('messageCaptcha', { username: 'agency@example.test', password: 'pw-secret' })).rejects.toMatchObject({
      code: ErrorCodes.XENA_UPSTREAM_UNEXPECTED_RESPONSE,
      statusCode: 502
    });
  });

  it('rejects malformed JSON-like challenge responses', async () => {
    const provider = liveProviderWith('{bad json');

    await expect(provider.createChallenge({ username: 'agency@example.test', password: 'pw-secret' })).rejects.toMatchObject({
      code: ErrorCodes.XENA_CONTRACT_CHANGED,
      statusCode: 502
    });
  });

  it('normalizes Axios timeouts safely', async () => {
    const transport: XenaAxiosTransport = {
      post: jest.fn(async () => {
        throw { isAxiosError: true, code: 'ECONNABORTED', message: 'timeout of 15000ms exceeded' };
      })
    } as XenaAxiosTransport;
    const client = new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport });

    await expect(client.post('messageCaptcha', { username: 'agency@example.test', password: 'pw-secret' })).rejects.toMatchObject({
      code: ErrorCodes.XENA_UPSTREAM_TIMEOUT,
      statusCode: 504
    });
  });

  it('does not save a pending challenge until upstream success is confirmed', async () => {
    class FailingProvider implements XenaProvider {
      async createChallenge(_input: XenaChallengeInput): Promise<XenaChallengeResult> {
        void _input;
        throw new AppError(ErrorCodes.XENA_CHALLENGE_REJECTED, 'Xena did not accept the verification-code request.', 400);
      }

      async verifyLogin(_input: XenaVerifyInput): Promise<XenaVerifyResult> {
        void _input;
        return { ok: false };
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

    const ctx = await startTestApp(new FailingProvider());
    try {
      await clearDatabase();
      const { apiKey } = await createClient();
      const response = await request(ctx.app)
        .post('/v1/connections/challenge')
        .set(auth(apiKey))
        .send({
          displayName: 'Main agency account',
          username: 'agency@example.test',
          password: 'pw-secret'
        })
        .expect(400);

      expect(response.body.error.code).toBe(ErrorCodes.XENA_CHALLENGE_REJECTED);
      expect(JSON.stringify(response.body)).not.toContain('verification_required');
      expect(await XenaConnectionModel.countDocuments()).toBe(0);
    } finally {
      await ctx.stop();
    }
  });

  it('does not put sensitive challenge fields in safe upstream logs', async () => {
    const infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    const transport: XenaAxiosTransport = {
      post: jest.fn(async () => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        data: { success: true, uuid: 'upstream-uuid', ttl: 60 }
      }))
    } as XenaAxiosTransport;
    const client = new XenaHttpClient({ baseURL: 'https://agency.xenalive.me/api', transport });

    try {
      await client.post('messageCaptcha', { username: 'agency@example.test', password: 'pw-secret' });
      const logged = JSON.stringify(infoSpy.mock.calls);
      expect(logged).toContain('/api/messageCaptcha');
      expect(logged).not.toContain('agency@example.test');
      expect(logged).not.toContain('pw-secret');
      expect(logged).not.toContain('upstream-uuid');
    } finally {
      infoSpy.mockRestore();
    }
  });
});
