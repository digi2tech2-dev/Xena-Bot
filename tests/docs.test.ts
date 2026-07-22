import request from 'supertest';
import { createApp } from '../src/app.js';
import { env } from '../src/config/env.js';
import { createOpenApiSpec } from '../src/config/swagger.js';
import { clearRateLimitBuckets } from '../src/middleware/rate-limit.js';
import { MockXenaProvider } from '../src/providers/mock-xena.provider.js';
import { ErrorCodes } from '../src/utils/errors.js';

describe('documentation and release hardening', () => {
  const originalDocsEnabled = env.DOCS_ENABLED;
  const originalRateLimitMax = env.RATE_LIMIT_MAX;
  const originalRateLimitWindowMs = env.RATE_LIMIT_WINDOW_MS;

  afterEach(() => {
    env.DOCS_ENABLED = originalDocsEnabled;
    env.RATE_LIMIT_MAX = originalRateLimitMax;
    env.RATE_LIMIT_WINDOW_MS = originalRateLimitWindowMs;
    clearRateLimitBuckets();
  });

  it('serves OpenAPI JSON and Swagger UI when docs are enabled', async () => {
    env.DOCS_ENABLED = true;
    const app = createApp(new MockXenaProvider());

    const openapi = await request(app).get('/openapi.json').expect(200);
    expect(openapi.body.openapi).toBe('3.0.3');
    expect(openapi.body.components.securitySchemes.ClientApiKey).toBeDefined();

    await request(app).get('/docs/').expect(200);
  });

  it('returns 404 for docs routes when docs are disabled', async () => {
    env.DOCS_ENABLED = false;
    const app = createApp(new MockXenaProvider());

    await request(app).get('/openapi.json').expect(404);
    await request(app).get('/docs').expect(404);
  });

  it('uses configured PUBLIC_BASE_URL in generated OpenAPI servers', () => {
    const spec = createOpenApiSpec('https://api.example.com');

    expect(spec.servers[0]).toEqual({ url: 'https://api.example.com', description: 'Configured API base URL' });
  });

  it('documents every public v1 route with ClientApiKey security', () => {
    const spec = createOpenApiSpec('https://api.example.com');
    const expectedProtectedPaths = [
      '/v1/connections/challenge',
      '/v1/connections/verify',
      '/v1/connections/{connectionId}',
      '/v1/connections/{connectionId}/users/{targetUid}',
      '/v1/connections/{connectionId}/balance',
      '/v1/recharges',
      '/v1/recharges/{rechargeId}'
    ];

    for (const path of expectedProtectedPaths) {
      expect(spec.paths[path as keyof typeof spec.paths]).toBeDefined();
      for (const operation of Object.values(spec.paths[path as keyof typeof spec.paths])) {
        expect(JSON.stringify(operation)).toContain('ClientApiKey');
      }
    }
    expect(JSON.stringify(spec.paths['/v1/recharges'].post.parameters)).toContain('IdempotencyKey');
    expect(JSON.stringify(spec.components.parameters)).toContain('Idempotency-Key');
  });

  it('keeps OpenAPI examples free of tokens, cookies, and local Windows paths', () => {
    const doc = JSON.stringify(createOpenApiSpec('https://api.example.com'));

    expect(doc).not.toMatch(/Admin-Token=/i);
    expect(doc).not.toMatch(/eyJ[A-Za-z0-9_-]+\./);
    expect(doc).not.toMatch(/C:\\Users\\/i);
    expect(doc).not.toMatch(/D:\\projects\\/i);
    expect(doc).not.toMatch(/xena-secret-token/i);
  });

  it('returns standardized 429 rate limit responses for v1 routes', async () => {
    env.RATE_LIMIT_MAX = 1;
    env.RATE_LIMIT_WINDOW_MS = 60_000;
    const app = createApp(new MockXenaProvider());

    await request(app).get('/v1/connections/con_missing').expect(401);
    const limited = await request(app).get('/v1/connections/con_missing').expect(429);

    expect(limited.headers['retry-after']).toBeDefined();
    expect(limited.body.error).toMatchObject({
      code: ErrorCodes.RATE_LIMIT_EXCEEDED,
      message: 'Too many requests. Please try again later.'
    });
  });
});
