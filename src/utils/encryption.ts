import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { env } from '../config/env.js';
import { AppError, ErrorCodes } from './errors.js';

const encryptedSchema = z.object({
  v: z.literal(1),
  iv: z.string().min(1),
  tag: z.string().min(1),
  data: z.string().min(1)
});

function keyBuffer(): Buffer {
  const key = Buffer.from(env.MASTER_ENCRYPTION_KEY, 'base64');
  if (key.length !== 32) {
    throw new AppError(ErrorCodes.INTERNAL, 'Invalid encryption key configuration.', 500);
  }
  return key;
}

export function encryptSecret(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBuffer(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return JSON.stringify({
    v: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: encrypted.toString('base64')
  });
}

export function decryptSecret(payload: string): string {
  const parsed = encryptedSchema.parse(JSON.parse(payload));
  const decipher = createDecipheriv('aes-256-gcm', keyBuffer(), Buffer.from(parsed.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(parsed.data, 'base64')),
    decipher.final()
  ]).toString('utf8');
}
