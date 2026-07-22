import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

export function generateClientApiKey(): { apiKey: string; prefix: string; hash: string } {
  const prefix = randomBytes(3).toString('hex');
  const secret = randomBytes(24).toString('base64url');
  const apiKey = `xra_live_${prefix}_${secret}`;
  return { apiKey, prefix, hash: hashApiKey(apiKey) };
}

export function hashApiKey(apiKey: string): string {
  return createHash('sha256').update(env.API_KEY_PEPPER).update(apiKey).digest('hex');
}

export function verifyApiKey(apiKey: string, hash: string): boolean {
  const a = Buffer.from(hashApiKey(apiKey), 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}
