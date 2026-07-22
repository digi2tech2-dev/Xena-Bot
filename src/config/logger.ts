import pino from 'pino';
import { env } from './env.js';

export const logger = pino({
  level: env.LOG_LEVEL,
  base: undefined,
  redact: {
    paths: [
      '*.password',
      '*.code',
      '*.uuid',
      '*.token',
      '*.secret',
      '*.api_key',
      '*.authorization',
      '*.cookie',
      '*.set-cookie',
      '*.apiKey',
      '*.encryptedPassword',
      '*.encryptedToken',
      '*.usernameEncrypted',
      '*.tokenEncrypted',
      '*.pendingChallenge',
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers.set-cookie'
    ],
    censor: '[REDACTED]'
  }
});
