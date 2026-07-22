import request from 'supertest';
import { decryptSecret, encryptSecret } from '../src/utils/encryption.js';
import { auth, clearDatabase, createClient, startTestApp } from './test-utils.js';

describe('security', () => {
  let ctx: Awaited<ReturnType<typeof startTestApp>>;

  beforeAll(async () => {
    ctx = await startTestApp();
  });

  afterAll(async () => {
    await ctx.stop();
  });

  beforeEach(async () => {
    await clearDatabase();
  });

  it('encrypts and decrypts secrets', () => {
    const encrypted = encryptSecret('secret-value');
    expect(encrypted).not.toContain('secret-value');
    expect(decryptSecret(encrypted)).toBe('secret-value');
  });

  it('rejects invalid encrypted payloads', () => {
    expect(() => decryptSecret('not-json')).toThrow();
    expect(() => decryptSecret(encryptSecret('secret').replace('data', 'broken'))).toThrow();
  });

  it('rejects invalid API keys', async () => {
    await request(ctx.app)
      .get('/v1/connections/con_missing')
      .set({ Authorization: 'Bearer xra_live_bad_key' })
      .expect(401);
  });

  it('does not return upstream secrets in connection responses', async () => {
    const { apiKey } = await createClient();
    const challenge = await request(ctx.app)
      .post('/v1/connections/challenge')
      .set(auth(apiKey))
      .send({
        displayName: 'Main agency account',
        username: 'agency@example.test',
        password: 'pw-secret'
      })
      .expect(200);

    const connectionId = challenge.body.data.connectionId;
    expect(JSON.stringify(challenge.body)).not.toContain('pw-secret');
    expect(JSON.stringify(challenge.body)).not.toContain('mock-uuid');

    const verified = await request(ctx.app)
      .post('/v1/connections/verify')
      .set(auth(apiKey))
      .send({ connectionId, code: '1234' })
      .expect(200);

    expect(JSON.stringify(verified.body)).not.toContain('mock-token');

    const connection = await request(ctx.app)
      .get(`/v1/connections/${connectionId}`)
      .set(auth(apiKey))
      .expect(200);

    expect(connection.body.data.username).toBe('ag***@example.test');
    expect(JSON.stringify(connection.body)).not.toContain('pw-secret');
    expect(JSON.stringify(connection.body)).not.toContain('mock-token');
    expect(JSON.stringify(connection.body)).not.toContain('pendingChallenge');
    expect(JSON.stringify(connection.body)).not.toContain('Encrypted');
  });
});
