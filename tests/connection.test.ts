import request from 'supertest';
import { auth, clearDatabase, createClient, startTestApp } from './test-utils.js';

describe('connection API', () => {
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

  it('starts a challenge with the mock provider', async () => {
    const { apiKey } = await createClient();
    const response = await request(ctx.app)
      .post('/v1/connections/challenge')
      .set(auth(apiKey))
      .send({
        displayName: 'Main agency account',
        username: 'agency@example.test',
        password: 'pw-secret'
      })
      .expect(200);

    expect(response.body.data.connectionId).toMatch(/^con_/);
    expect(response.body.data.status).toBe('verification_required');
    expect(ctx.provider.challengeCalls).toBe(1);
  });

  it('verifies a mock provider challenge', async () => {
    const { apiKey } = await createClient();
    const challenge = await request(ctx.app)
      .post('/v1/connections/challenge')
      .set(auth(apiKey))
      .send({
        displayName: 'Main agency account',
        username: 'agency@example.test',
        password: 'pw-secret'
      });

    const response = await request(ctx.app)
      .post('/v1/connections/verify')
      .set(auth(apiKey))
      .send({ connectionId: challenge.body.data.connectionId, code: '1234' })
      .expect(200);

    expect(response.body.data.status).toBe('connected');
    expect(ctx.provider.verifyCalls).toBe(1);
  });

  it('fails a wrong verification code', async () => {
    const { apiKey } = await createClient();
    const challenge = await request(ctx.app)
      .post('/v1/connections/challenge')
      .set(auth(apiKey))
      .send({
        displayName: 'Main agency account',
        username: 'agency@example.test',
        password: 'pw-secret'
      });

    await request(ctx.app)
      .post('/v1/connections/verify')
      .set(auth(apiKey))
      .send({ connectionId: challenge.body.data.connectionId, code: '0000' })
      .expect(409);
  });

  it('does not let one client access another client connection', async () => {
    const first = await createClient('First Client');
    const second = await createClient('Second Client');

    const challenge = await request(ctx.app)
      .post('/v1/connections/challenge')
      .set(auth(first.apiKey))
      .send({
        displayName: 'Main agency account',
        username: 'agency@example.test',
        password: 'pw-secret'
      })
      .expect(200);

    await request(ctx.app)
      .get(`/v1/connections/${challenge.body.data.connectionId}`)
      .set(auth(second.apiKey))
      .expect(404);
  });
});
