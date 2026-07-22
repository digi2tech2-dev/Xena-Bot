import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const rawEnv = {
  NODE_ENV: process.env.NODE_ENV,
  PORT: process.env.PORT,
  PUBLIC_BASE_URL: process.env.PUBLIC_BASE_URL,
  MONGODB_URI: process.env.MONGODB_URI,
  API_KEY_PEPPER: process.env.API_KEY_PEPPER,
  MASTER_ENCRYPTION_KEY: process.env.MASTER_ENCRYPTION_KEY,
  LOG_LEVEL: process.env.LOG_LEVEL,
  XENA_PROVIDER_MODE: process.env.XENA_PROVIDER_MODE,
  XENA_BASE_URL: process.env.XENA_BASE_URL,
  XENA_LIVE_ENABLED: process.env.XENA_LIVE_ENABLED,
  XENA_SEND_TOKEN_COOKIE: process.env.XENA_SEND_TOKEN_COOKIE,
  XENA_USER_AGENT: process.env.XENA_USER_AGENT,
  XENA_TIMEZONE_OFFSET_MINUTES: process.env.XENA_TIMEZONE_OFFSET_MINUTES,
  XENA_CONNECT_TIMEOUT_MS: process.env.XENA_CONNECT_TIMEOUT_MS,
  XENA_RESPONSE_TIMEOUT_MS: process.env.XENA_RESPONSE_TIMEOUT_MS,
  TRUST_PROXY_HOPS: process.env.TRUST_PROXY_HOPS,
  CORS_ALLOWED_ORIGINS: process.env.CORS_ALLOWED_ORIGINS,
  DOCS_ENABLED: process.env.DOCS_ENABLED,
  DOCS_TRY_IT_OUT_ENABLED: process.env.DOCS_TRY_IT_OUT_ENABLED,
  REQUEST_BODY_LIMIT: process.env.REQUEST_BODY_LIMIT,
  SHUTDOWN_TIMEOUT_MS: process.env.SHUTDOWN_TIMEOUT_MS,
  RATE_LIMIT_WINDOW_MS: process.env.RATE_LIMIT_WINDOW_MS,
  RATE_LIMIT_MAX: process.env.RATE_LIMIT_MAX,
  AUTH_RATE_LIMIT_MAX: process.env.AUTH_RATE_LIMIT_MAX,
  RECHARGE_RATE_LIMIT_MAX: process.env.RECHARGE_RATE_LIMIT_MAX
};

const isProduction = rawEnv.NODE_ENV === 'production';

if (!isProduction && !rawEnv.API_KEY_PEPPER) rawEnv.API_KEY_PEPPER = 'dev-api-key-pepper';
if (!rawEnv.LOG_LEVEL) rawEnv.LOG_LEVEL = rawEnv.NODE_ENV === 'test' ? 'silent' : 'info';
if (!isProduction && !rawEnv.MASTER_ENCRYPTION_KEY) {
  rawEnv.MASTER_ENCRYPTION_KEY = randomBytes(32).toString('base64');
}

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  PUBLIC_BASE_URL: z.string().url().optional(),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/xena_recharge_adapter'),
  API_KEY_PEPPER: z.string().min(8),
  MASTER_ENCRYPTION_KEY: z
    .string()
    .refine((value) => Buffer.from(value, 'base64').length === 32, 'MASTER_ENCRYPTION_KEY must be 32 bytes base64 encoded'),
  LOG_LEVEL: z.string().default('info'),
  XENA_PROVIDER_MODE: z.enum(['mock', 'live']).default('mock'),
  XENA_BASE_URL: z.string().url().default('https://agency.xenalive.me/api'),
  XENA_LIVE_ENABLED: z.coerce.boolean().default(false),
  XENA_SEND_TOKEN_COOKIE: z.coerce.boolean().default(false),
  XENA_USER_AGENT: z
    .string()
    .min(1)
    .default('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'),
  XENA_TIMEZONE_OFFSET_MINUTES: z.coerce.number().int().min(-840).max(840).default(-180),
  XENA_CONNECT_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),
  XENA_RESPONSE_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  CORS_ALLOWED_ORIGINS: z.string().default(''),
  DOCS_ENABLED: z.coerce.boolean().default(true),
  DOCS_TRY_IT_OUT_ENABLED: z.coerce.boolean().default(false),
  REQUEST_BODY_LIMIT: z.string().regex(/^[1-9]\d*(b|kb|mb)$/i).default('100kb'),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
  RECHARGE_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30)
}).superRefine((value, ctx) => {
  if (value.NODE_ENV !== 'production') return;

  if (!process.env.API_KEY_PEPPER) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['API_KEY_PEPPER'], message: 'API_KEY_PEPPER is required in production.' });
  }
  if (!process.env.MASTER_ENCRYPTION_KEY) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['MASTER_ENCRYPTION_KEY'], message: 'MASTER_ENCRYPTION_KEY is required in production.' });
  }
  if (!process.env.MONGODB_URI) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['MONGODB_URI'], message: 'MONGODB_URI is required in production.' });
  }
  if (!value.PUBLIC_BASE_URL) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['PUBLIC_BASE_URL'], message: 'PUBLIC_BASE_URL is required in production.' });
  } else if (!value.PUBLIC_BASE_URL.startsWith('https://')) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['PUBLIC_BASE_URL'], message: 'PUBLIC_BASE_URL must be an HTTPS URL in production.' });
  }
});

const parsed = schema.safeParse(rawEnv);

if (!parsed.success) {
  console.error('Invalid environment configuration', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
