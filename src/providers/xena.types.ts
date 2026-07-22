import { ErrorCode } from '../utils/errors.js';

export interface XenaChallengeInput {
  username: string;
  password: string;
}

export interface XenaChallengeResult {
  uuid: string;
  expiresAt: Date;
}

export interface XenaVerifyInput {
  username: string;
  password: string;
  uuid: string;
  code: string;
}

export interface XenaVerifyResult {
  ok: boolean;
  token?: string;
  tokenExpiresAt?: Date;
  errorCode?: ErrorCode;
  errorMessage?: string;
  errorStatusCode?: number;
}

export interface XenaRechargeInput {
  token: string;
  uid: string;
  amount: number;
  clientReference?: string;
}

export interface XenaRechargeResult {
  status: 'succeeded' | 'failed' | 'unknown';
  providerMessage?: string;
  errorCode?: string;
  errorMessage?: string;
  providerResponseSanitized?: Record<string, unknown>;
}

export interface XenaTargetProfileInput {
  token: string;
  uid: string;
}

export interface XenaTargetProfile {
  uid: string;
  nickname: string | null;
  avatar: string | null;
  country: string | null;
  valid: true;
}

export interface XenaTargetProfileResult {
  ok: boolean;
  profile?: XenaTargetProfile;
  errorCode?: ErrorCode;
  errorMessage?: string;
  errorStatusCode?: number;
  reauthenticationRequired?: boolean;
}

export interface XenaBalanceInput {
  token: string;
}

export interface XenaBalanceResult {
  ok: boolean;
  balance?: number;
  errorCode?: ErrorCode;
  errorMessage?: string;
  errorStatusCode?: number;
  reauthenticationRequired?: boolean;
}

export interface XenaProvider {
  createChallenge(input: XenaChallengeInput): Promise<XenaChallengeResult>;
  verifyLogin(input: XenaVerifyInput): Promise<XenaVerifyResult>;
  getTargetProfile(input: XenaTargetProfileInput): Promise<XenaTargetProfileResult>;
  getBalance(input: XenaBalanceInput): Promise<XenaBalanceResult>;
  recharge(input: XenaRechargeInput): Promise<XenaRechargeResult>;
}
