import { z } from 'zod';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';
import { AppError, ErrorCodes } from '../utils/errors.js';
import { XenaHttpClient, XenaHttpResponse, XenaRequestOptions } from './xena.client.js';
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
} from './xena.types.js';
import { MockXenaProvider } from './mock-xena.provider.js';

const challengeSuccessSchema = z
  .object({
    success: z.literal(true),
    uuid: z.string().trim().min(1),
    ttl: z.coerce.number().positive().optional()
  })
  .passthrough();

const challengeEnvelopeSuccessSchema = z
  .object({
    data: challengeSuccessSchema
  })
  .passthrough();

const challengeRejectedSchema = z
  .object({
    success: z.literal(false)
  })
  .passthrough();

const challengeEnvelopeRejectedSchema = z
  .object({
    data: challengeRejectedSchema
  })
  .passthrough();

const scalarSchema = z.union([z.string(), z.number(), z.boolean()]);

const loginSuccessSchema = z
  .object({
    code: z.literal(200),
    msg: z.string().optional(),
    token: z.string().trim().min(1)
  })
  .passthrough();

const loginEnvelopeSchema = z
  .object({
    code: scalarSchema.optional(),
    msg: z.string().optional(),
    message: z.string().optional(),
    data: z.unknown().optional()
  })
  .passthrough();

const rechargeResponseSchema = z.object({
  code: z.union([z.number(), z.string()]).optional(),
  msg: z.string().optional(),
  success: z.boolean().optional(),
  data: z.unknown().optional()
});

const balanceValueSchema = z.preprocess((value) => {
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return value;
}, z.number().int().nonnegative().safe());

const balanceSuccessSchema = z
  .object({
    code: z.literal(200),
    msg: z.string().optional(),
    statistic: z
      .object({
        balance: balanceValueSchema
      })
      .passthrough()
  })
  .passthrough();

const balanceEnvelopeSchema = z
  .object({
    code: scalarSchema.optional(),
    msg: z.string().optional(),
    message: z.string().optional(),
    statistic: z.unknown().optional()
  })
  .passthrough();

const profileSuccessSchema = z
  .object({
    code: z.literal(200),
    msg: z.string().optional(),
    data: z
      .object({
        success: z.literal(true),
        uid: z.union([z.string().regex(/^\d+$/), z.number().int().nonnegative()]),
        nickName: z.string().min(1),
        avatar: z.string().nullable().optional(),
        country: z.string().nullable().optional(),
        gender: z.unknown().optional(),
        region: z.unknown().optional()
      })
      .passthrough()
  })
  .passthrough();

const profileNotFoundSchema = z
  .object({
    code: z.literal(200),
    data: z
      .object({
        success: z.literal(false)
      })
      .passthrough()
  })
  .passthrough();

const profileEnvelopeSchema = z
  .object({
    code: scalarSchema.optional(),
    msg: z.string().optional(),
    message: z.string().optional(),
    data: z.unknown().optional()
  })
  .passthrough();

const FALLBACK_CHALLENGE_TTL_SECONDS = 60;
const AUTHLESS_XENA_LOGIN_HEADERS = {
  Accept: 'application/json, text/plain, */*',
  'Content-Type': 'application/json;charset=UTF-8',
  Istoken: 'false',
  Origin: 'https://agency.xenalive.me',
  Referer: 'https://agency.xenalive.me/login?redirect=%2Findex',
  'Accept-Language': 'en-US,en;q=0.9'
};

const loginRequestSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
  code: z.string().min(1),
  uuid: z.string().min(1),
  deviceToken: z.string(),
  deviceMsg: z.string()
});

export interface XenaProviderHttpClient {
  post(path: string, body: unknown, tokenOrOptions?: string | XenaRequestOptions): Promise<unknown>;
  postWithMeta?(path: string, body: unknown, tokenOrOptions?: string | XenaRequestOptions): Promise<XenaHttpResponse>;
  get?(path: string, tokenOrOptions?: string | XenaRequestOptions): Promise<unknown>;
  getWithMeta?(path: string, tokenOrOptions?: string | XenaRequestOptions): Promise<XenaHttpResponse>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function objectKeys(value: unknown): string[] {
  return isRecord(value) ? Object.keys(value).slice(0, 20) : [];
}

function safeScalar(value: unknown): string | number | boolean | undefined {
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 120) return undefined;
  if (/@/.test(trimmed)) return undefined;
  if (/bearer|token|password|authorization|cookie|jwt/i.test(trimmed)) return undefined;
  if (/typeerror|referenceerror|syntaxerror|cannot read properties/i.test(trimmed)) return undefined;
  if (/eyJ[A-Za-z0-9_-]+\./.test(trimmed)) return undefined;
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i.test(trimmed)) return undefined;
  return trimmed;
}

function safeMessage(value: unknown): string | undefined {
  const scalar = safeScalar(value);
  return typeof scalar === 'string' ? scalar : undefined;
}

function tokenLocation(payload: unknown): string | null {
  if (!isRecord(payload)) return null;
  const token = payload.token;
  return typeof token === 'string' && token.trim() ? 'token' : null;
}

function logLoginDiagnostics(response: XenaHttpResponse, payload: unknown): void {
  const parsed = loginEnvelopeSchema.safeParse(payload);
  const body = parsed.success ? parsed.data : {};
  const data = isRecord(body.data) ? body.data : undefined;
  const location = tokenLocation(payload);

  logger.info(
    {
      method: 'POST',
      hostname: response.url.hostname,
      pathname: response.url.pathname,
      upstreamStatus: response.status,
      responseContentType: response.contentType || null,
      isJsonObject: isRecord(payload),
      topLevelKeys: objectKeys(payload),
      upstreamCode: safeScalar(body.code),
      hasUpstreamMessage: typeof body.msg === 'string' || typeof body.message === 'string',
      upstreamMessage: safeMessage(body.msg ?? body.message),
      dataKeys: objectKeys(data),
      hasToken: Boolean(location),
      tokenLocation: location
    },
    'xena login response metadata'
  );
}

function logProfileDiagnostics(response: XenaHttpResponse, payload: unknown): void {
  const parsed = profileEnvelopeSchema.safeParse(payload);
  const body = parsed.success ? parsed.data : {};
  const data = isRecord(body.data) ? body.data : undefined;
  const success = profileSuccessSchema.safeParse(payload);

  logger.info(
    {
      pathname: response.url.pathname,
      upstreamStatus: response.status,
      responseContentType: response.contentType || null,
      isJsonObject: isRecord(payload),
      topLevelKeys: objectKeys(payload),
      upstreamCode: safeScalar(body.code),
      hasProfile: Boolean(data),
      profileFieldNames: objectKeys(data),
      targetFound: success.success
    },
    'xena profile response metadata'
  );
}

function logBalanceDiagnostics(response: XenaHttpResponse, payload: unknown): void {
  const parsed = balanceEnvelopeSchema.safeParse(payload);
  const body = parsed.success ? parsed.data : {};
  const statistic = isRecord(body.statistic) ? body.statistic : undefined;

  logger.info(
    {
      pathname: response.url.pathname,
      upstreamStatus: response.status,
      responseContentType: response.contentType || null,
      isJsonObject: isRecord(payload),
      topLevelKeys: objectKeys(payload),
      upstreamCode: safeScalar(body.code),
      hasStatistic: Boolean(statistic),
      hasBalance: statistic ? Object.prototype.hasOwnProperty.call(statistic, 'balance') : false,
      balanceType: statistic && Object.prototype.hasOwnProperty.call(statistic, 'balance') ? typeof statistic.balance : undefined
    },
    'xena balance response metadata'
  );
}

function normalizeProfileFailure(response: XenaHttpResponse, payload: unknown): XenaTargetProfileResult {
  const parsed = profileEnvelopeSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      ok: false,
      errorCode: ErrorCodes.XENA_PROFILE_CONTRACT_CHANGED,
      errorMessage: 'Xena returned an unexpected user-profile response.',
      errorStatusCode: 502
    };
  }

  const upstreamCode = parsed.data.code;
  const upstreamMessage = parsed.data.msg ?? parsed.data.message;
  const safeUpstreamMessage = safeMessage(upstreamMessage);
  const haystack = [String(upstreamCode ?? ''), safeUpstreamMessage ?? ''].join(' ').toLowerCase();

  if (response.status === 401 || response.status === 403 || /auth|token|login|unauthorized|forbidden/.test(haystack)) {
    return {
      ok: false,
      errorCode: ErrorCodes.XENA_REAUTHENTICATION_REQUIRED,
      errorMessage: 'Reconnect the Xena agency account.',
      errorStatusCode: 409,
      reauthenticationRequired: true
    };
  }

  if (response.status === 404 || /not found|invalid|missing/.test(haystack)) {
    return {
      ok: false,
      errorCode: ErrorCodes.TARGET_USER_NOT_FOUND,
      errorMessage: 'The target Xena user was not found.',
      errorStatusCode: 404
    };
  }

  if (response.status >= 500) {
    return {
      ok: false,
      errorCode: ErrorCodes.XENA_PROFILE_UPSTREAM_ERROR,
      errorMessage: 'Xena could not verify the target user.',
      errorStatusCode: 502
    };
  }

  return {
    ok: false,
    errorCode: ErrorCodes.TARGET_USER_NOT_FOUND,
    errorMessage: 'The target Xena user was not found.',
    errorStatusCode: 404
  };
}

function reauthenticationBalanceResult(): XenaBalanceResult {
  return {
    ok: false,
    errorCode: ErrorCodes.XENA_REAUTHENTICATION_REQUIRED,
    errorMessage: 'Reconnect the Xena agency account.',
    errorStatusCode: 409,
    reauthenticationRequired: true
  };
}

function upstreamBalanceErrorResult(): XenaBalanceResult {
  return {
    ok: false,
    errorCode: ErrorCodes.XENA_BALANCE_UPSTREAM_ERROR,
    errorMessage: 'Xena could not retrieve the current balance.',
    errorStatusCode: 502
  };
}

function contractChangedBalanceResult(): XenaBalanceResult {
  return {
    ok: false,
    errorCode: ErrorCodes.XENA_BALANCE_CONTRACT_CHANGED,
    errorMessage: 'Xena returned an unexpected balance response.',
    errorStatusCode: 502
  };
}

function parseBalanceResponse(response: XenaHttpResponse): XenaBalanceResult {
  logBalanceDiagnostics(response, response.data);

  const parsed = balanceSuccessSchema.safeParse(response.data);
  if (response.status >= 200 && response.status < 300 && parsed.success) {
    return {
      ok: true,
      balance: parsed.data.statistic.balance
    };
  }

  const envelope = balanceEnvelopeSchema.safeParse(response.data);
  const upstreamCode = envelope.success ? envelope.data.code : undefined;
  if (response.status === 401 || response.status === 403 || String(upstreamCode) === '401') {
    return reauthenticationBalanceResult();
  }

  if (response.status >= 200 && response.status < 300 && String(upstreamCode) === '200') {
    return contractChangedBalanceResult();
  }

  return upstreamBalanceErrorResult();
}

function parseProfileResponse(response: XenaHttpResponse): XenaTargetProfileResult {
  logProfileDiagnostics(response, response.data);
  const parsed = profileSuccessSchema.safeParse(response.data);
  if (response.status >= 200 && response.status < 300 && parsed.success) {
    const profile = parsed.data.data;
    return {
      ok: true,
      profile: {
        uid: String(profile.uid),
        nickname: profile.nickName,
        avatar: profile.avatar ?? null,
        country: profile.country ?? null,
        valid: true
      }
    };
  }

  if (response.status >= 200 && response.status < 300) {
    const notFound = profileNotFoundSchema.safeParse(response.data);
    if (notFound.success) {
      return {
        ok: false,
        errorCode: ErrorCodes.TARGET_USER_NOT_FOUND,
        errorMessage: 'The target Xena user was not found.',
        errorStatusCode: 404
      };
    }

    return {
      ok: false,
      errorCode: ErrorCodes.XENA_PROFILE_CONTRACT_CHANGED,
      errorMessage: 'Xena returned an unexpected user-profile response.',
      errorStatusCode: 502
    };
  }

  return normalizeProfileFailure(response, response.data);
}

function logLoginBodyDiagnostics(input: unknown): void {
  const body = isRecord(input) ? input : {};
  logger.info(
    {
      hasUsername: typeof body.username === 'string' && body.username.length > 0,
      hasPassword: typeof body.password === 'string' && body.password.length > 0,
      hasCode: typeof body.code === 'string' && body.code.length > 0,
      hasUuid: typeof body.uuid === 'string' && body.uuid.length > 0,
      deviceTokenType: typeof body.deviceToken,
      deviceMsgType: typeof body.deviceMsg,
      deviceTokenEmpty: body.deviceToken === '',
      deviceMsgEmpty: body.deviceMsg === ''
    },
    'xena login body metadata'
  );
}

function normalizeLoginFailure(response: XenaHttpResponse, payload: unknown): XenaVerifyResult {
  const parsed = loginEnvelopeSchema.safeParse(payload);
  if (!parsed.success) {
    return {
      ok: false,
      errorCode: ErrorCodes.XENA_LOGIN_CONTRACT_CHANGED,
      errorMessage: 'Xena returned an unexpected login response.',
      errorStatusCode: 502
    };
  }

  const upstreamCode = parsed.data.code;
  const upstreamMessage = parsed.data.msg ?? parsed.data.message;
  const safeUpstreamMessage = safeMessage(upstreamMessage);
  const haystack = [String(upstreamCode ?? ''), safeUpstreamMessage ?? ''].join(' ').toLowerCase();

  if (/expired|expire|ttl|uuid/.test(haystack)) {
    return {
      ok: false,
      errorCode: ErrorCodes.XENA_CHALLENGE_EXPIRED,
      errorMessage: safeUpstreamMessage ?? 'The Xena verification challenge expired.',
      errorStatusCode: 409
    };
  }

  if (/invalid|incorrect|wrong|captcha|verification|code/.test(haystack)) {
    return {
      ok: false,
      errorCode: ErrorCodes.XENA_INVALID_VERIFICATION_CODE,
      errorMessage: safeUpstreamMessage ?? 'The Xena verification code was rejected.',
      errorStatusCode: 409
    };
  }

  if (response.status >= 500) {
    return {
      ok: false,
      errorCode: ErrorCodes.XENA_LOGIN_UPSTREAM_ERROR,
      errorMessage: safeUpstreamMessage ?? 'Xena could not complete the login request.',
      errorStatusCode: 502
    };
  }

  return {
    ok: false,
    errorCode: ErrorCodes.XENA_LOGIN_REJECTED,
    errorMessage: safeUpstreamMessage ?? 'Xena rejected the login request.',
    errorStatusCode: 409
  };
}

function parseLoginResponse(response: XenaHttpResponse): XenaVerifyResult {
  logLoginDiagnostics(response, response.data);

  const parsed = loginSuccessSchema.safeParse(response.data);
  if (response.status >= 200 && response.status < 300 && parsed.success) {
    return {
      ok: true,
      token: parsed.data.token
    };
  }

  const envelope = loginEnvelopeSchema.safeParse(response.data);
  if (response.status >= 200 && response.status < 300 && envelope.success && String(envelope.data.code) !== '200') {
    return normalizeLoginFailure(response, response.data);
  }

  if (response.status >= 200 && response.status < 300) {
    return {
      ok: false,
      errorCode: ErrorCodes.XENA_LOGIN_CONTRACT_CHANGED,
      errorMessage: 'Xena returned an unexpected login response.',
      errorStatusCode: 502
    };
  }

  return normalizeLoginFailure(response, response.data);
}

function parseChallengeResponse(payload: unknown): { uuid: string; ttlSeconds: number } {
  const directSuccess = challengeSuccessSchema.safeParse(payload);
  const envelopeSuccess = challengeEnvelopeSuccessSchema.safeParse(payload);
  const success = directSuccess.success ? directSuccess.data : envelopeSuccess.success ? envelopeSuccess.data.data : null;

  if (success) {
    const ttlSeconds = success.ttl ?? FALLBACK_CHALLENGE_TTL_SECONDS;
    logger.info(
      {
        success: true,
        hasUuid: true,
        ttl: ttlSeconds
      },
      'xena challenge accepted'
    );
    return {
      uuid: success.uuid,
      ttlSeconds
    };
  }

  const rejected = challengeRejectedSchema.safeParse(payload);
  const envelopeRejected = challengeEnvelopeRejectedSchema.safeParse(payload);
  if (rejected.success || envelopeRejected.success) {
    throw new AppError(ErrorCodes.XENA_CHALLENGE_REJECTED, 'Xena did not accept the verification-code request.', 400);
  }

  throw new AppError(ErrorCodes.XENA_CONTRACT_CHANGED, 'Xena returned an unexpected response.', 502);
}

export class LiveXenaProvider implements XenaProvider {
  constructor(
    private readonly client: XenaProviderHttpClient = new XenaHttpClient(),
    liveEnabled = env.XENA_LIVE_ENABLED,
    private readonly timezoneOffsetMinutes = env.XENA_TIMEZONE_OFFSET_MINUTES
  ) {
    if (!liveEnabled) {
      throw new AppError(ErrorCodes.XENA_LIVE_DISABLED, 'Live Xena mode is disabled.', 403);
    }
  }

  async createChallenge(input: XenaChallengeInput): Promise<XenaChallengeResult> {
    const payload = await this.client.post(
      'messageCaptcha',
      {
        username: input.username,
        password: input.password
      },
      { headers: AUTHLESS_XENA_LOGIN_HEADERS }
    );
    const parsed = parseChallengeResponse(payload);
    // Capture evidence shows ttl=60. Use this fallback only if Xena omits ttl.
    const expiresAt = new Date(Date.now() + parsed.ttlSeconds * 1000);
    return {
      uuid: parsed.uuid,
      expiresAt
    };
  }

  async verifyLogin(input: XenaVerifyInput): Promise<XenaVerifyResult> {
    const loginBody = {
      username: input.username,
      password: input.password,
      code: input.code,
      uuid: input.uuid,
      deviceToken: '',
      deviceMsg: ''
    };
    logLoginBodyDiagnostics(loginBody);
    const parsedLoginBody = loginRequestSchema.safeParse(loginBody);
    if (!parsedLoginBody.success) {
      throw new AppError(ErrorCodes.INTERNAL, 'Invalid Xena login request state.', 500);
    }
    const response = this.client.postWithMeta
      ? await this.client.postWithMeta('login', parsedLoginBody.data, {
          headers: AUTHLESS_XENA_LOGIN_HEADERS
        })
      : {
          data: await this.client.post('login', parsedLoginBody.data, {
            headers: AUTHLESS_XENA_LOGIN_HEADERS
          }),
          status: 200,
          contentType: '',
          url: new URL(`${env.XENA_BASE_URL.replace(/\/+$/, '')}/login`)
        };
    return parseLoginResponse(response);
  }

  async getTargetProfile(input: XenaTargetProfileInput): Promise<XenaTargetProfileResult> {
    const encodedUid = encodeURIComponent(input.uid);
    const path = `agency/to-user/profile/${encodedUid}`;
    const response = this.client.getWithMeta
      ? await this.client.getWithMeta(path, input.token)
      : {
          data: await this.client.get!(path, input.token),
          status: 200,
          contentType: '',
          url: new URL(`${env.XENA_BASE_URL.replace(/\/+$/, '')}/${path}`)
        };
    return parseProfileResponse(response);
  }

  async getBalance(input: XenaBalanceInput): Promise<XenaBalanceResult> {
    const path = 'agency/to-user/listStatistic';
    try {
      const response = this.client.getWithMeta
        ? await this.client.getWithMeta(path, {
            token: input.token,
            query: { timezoneOffset: this.timezoneOffsetMinutes }
          })
        : {
            data: await this.client.get!(path, {
              token: input.token,
              query: { timezoneOffset: this.timezoneOffsetMinutes }
            }),
            status: 200,
            contentType: '',
            url: new URL(`${env.XENA_BASE_URL.replace(/\/+$/, '')}/${path}?timezoneOffset=${this.timezoneOffsetMinutes}`)
          };
      return parseBalanceResponse(response);
    } catch (error) {
      if (error instanceof AppError && error.code === ErrorCodes.XENA_UPSTREAM_TIMEOUT) {
        return upstreamBalanceErrorResult();
      }
      if (error instanceof AppError) {
        return upstreamBalanceErrorResult();
      }
      return upstreamBalanceErrorResult();
    }
  }

  async recharge(input: XenaRechargeInput): Promise<XenaRechargeResult> {
    const payload = await this.client.post(
      'agency/to-user/recharge',
      {
        uid: input.uid,
        amount: input.amount,
        note1: input.clientReference ?? '',
        note2: '',
        note3: '',
        deviceToken: ''
      },
      input.token
    );
    const parsed = rechargeResponseSchema.safeParse(payload);
    if (!parsed.success) {
      return {
        status: 'unknown',
        errorCode: 'MALFORMED_RESPONSE',
        errorMessage: 'Recharge response could not be parsed.'
      };
    }
    const ok = parsed.data.success === true || String(parsed.data.code) === '200';
    if (ok) {
      return {
        status: 'succeeded',
        providerMessage: parsed.data.msg ?? 'Recharge succeeded.',
        providerResponseSanitized: parsed.data as Record<string, unknown>
      };
    }
    return {
      status: 'failed',
      errorCode: String(parsed.data.code ?? 'RECHARGE_FAILED'),
      errorMessage: parsed.data.msg ?? 'Recharge failed.',
      providerMessage: parsed.data.msg ?? 'Recharge failed.',
      providerResponseSanitized: parsed.data as Record<string, unknown>
    };
  }
}

export interface CreateXenaProviderOptions {
  providerMode?: 'mock' | 'live';
  liveEnabled?: boolean;
  liveClient?: XenaHttpClient;
}

export function createXenaProvider(options: CreateXenaProviderOptions = {}): XenaProvider {
  const providerMode = options.providerMode ?? env.XENA_PROVIDER_MODE;
  const liveEnabled = options.liveEnabled ?? env.XENA_LIVE_ENABLED;

  if (providerMode === 'mock') {
    logger.info({ providerMode, liveEnabled, selectedProvider: 'mock-xena' }, 'xena provider selected');
    return new MockXenaProvider();
  }

  if (!liveEnabled) {
    throw new AppError(ErrorCodes.XENA_LIVE_DISABLED, 'Live Xena mode is disabled.', 403);
  }

  logger.info({ providerMode, liveEnabled, selectedProvider: 'xena-live' }, 'xena provider selected');
  return new LiveXenaProvider(options.liveClient, liveEnabled);
}
