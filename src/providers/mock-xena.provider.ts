import { randomUUID } from 'node:crypto';
import {
  XenaChallengeInput,
  XenaChallengeResult,
  XenaBalanceInput,
  XenaBalanceResult,
  XenaProvider,
  XenaRechargeInput,
  XenaRechargeResult,
  XenaTargetProfileInput,
  XenaTargetProfileResult,
  XenaVerifyInput,
  XenaVerifyResult
} from './xena.types.js';
import { ErrorCodes } from '../utils/errors.js';

export class MockXenaProvider implements XenaProvider {
  challengeCalls = 0;
  verifyCalls = 0;
  profileCalls = 0;
  balanceCalls = 0;
  rechargeCalls = 0;

  async createChallenge(_input: XenaChallengeInput): Promise<XenaChallengeResult> {
    void _input;
    this.challengeCalls += 1;
    return {
      uuid: `mock-uuid-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 10 * 60_000)
    };
  }

  async verifyLogin(input: XenaVerifyInput): Promise<XenaVerifyResult> {
    this.verifyCalls += 1;
    if (input.code !== '1234') {
      return {
        ok: false,
        errorCode: ErrorCodes.XENA_INVALID_VERIFICATION_CODE,
        errorMessage: 'Verification code is invalid.'
      };
    }
    return {
      ok: true,
      token: `mock-token-${randomUUID()}`,
      tokenExpiresAt: new Date(Date.now() + 60 * 60_000)
    };
  }

  async getTargetProfile(input: XenaTargetProfileInput): Promise<XenaTargetProfileResult> {
    this.profileCalls += 1;
    if (input.uid === '0000000') {
      return {
        ok: false,
        errorCode: ErrorCodes.TARGET_USER_NOT_FOUND,
        errorMessage: 'The target Xena user was not found.',
        errorStatusCode: 404
      };
    }
    if (input.uid === '8888888') {
      return {
        ok: false,
        errorCode: ErrorCodes.XENA_REAUTHENTICATION_REQUIRED,
        errorMessage: 'Reconnect the Xena agency account.',
        errorStatusCode: 409,
        reauthenticationRequired: true
      };
    }
    if (input.uid === '9999998') {
      return {
        ok: false,
        errorCode: ErrorCodes.XENA_PROFILE_UPSTREAM_ERROR,
        errorMessage: 'Xena could not verify the target user.',
        errorStatusCode: 502
      };
    }
    return {
      ok: true,
      profile: {
        uid: input.uid,
        nickname: `Mock user ${input.uid}`,
        avatar: null,
        country: 'EG',
        valid: true
      }
    };
  }

  async getBalance(input: XenaBalanceInput): Promise<XenaBalanceResult> {
    this.balanceCalls += 1;
    if (input.token.includes('balance-auth-expired')) {
      return {
        ok: false,
        errorCode: ErrorCodes.XENA_REAUTHENTICATION_REQUIRED,
        errorMessage: 'Reconnect the Xena agency account.',
        errorStatusCode: 409,
        reauthenticationRequired: true
      };
    }
    if (input.token.includes('balance-malformed')) {
      return {
        ok: false,
        errorCode: ErrorCodes.XENA_BALANCE_CONTRACT_CHANGED,
        errorMessage: 'Xena returned an unexpected balance response.',
        errorStatusCode: 502
      };
    }
    if (input.token.includes('balance-upstream-failure')) {
      return {
        ok: false,
        errorCode: ErrorCodes.XENA_BALANCE_UPSTREAM_ERROR,
        errorMessage: 'Xena could not retrieve the current balance.',
        errorStatusCode: 502
      };
    }
    return {
      ok: true,
      balance: 1_000_000
    };
  }

  async recharge(input: XenaRechargeInput): Promise<XenaRechargeResult> {
    this.rechargeCalls += 1;
    if (input.uid === '0000000') {
      return {
        status: 'failed',
        errorCode: 'INVALID_TARGET',
        errorMessage: 'Target user was not found.',
        providerMessage: 'Target user was not found.'
      };
    }
    if (input.uid === '7777777') {
      return {
        status: 'failed',
        errorCode: 'INSUFFICIENT_BALANCE',
        errorMessage: 'Insufficient balance.',
        providerMessage: 'Insufficient balance.'
      };
    }
    if (input.uid === '9999999') {
      return {
        status: 'unknown',
        errorCode: 'TIMEOUT',
        errorMessage: 'The provider outcome is uncertain after timeout.'
      };
    }
    return {
      status: 'succeeded',
      providerMessage: `Recharge completed for ${input.uid}.`,
      providerResponseSanitized: {
        uid: input.uid,
        amount: input.amount,
        reference: input.clientReference ?? null
      }
    };
  }
}
