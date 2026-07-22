import request from 'supertest';
import {
  auth,
  clearDatabase,
  createClient,
  createConnectedConnection,
  startTestApp
} from './test-utils.js';

describe('idempotency', () => {
  let ctx: Awaited<ReturnType<typeof startTestApp>>;

  beforeAll(async () => {
    ctx = await startTestApp();
  });

  afterAll(async () => {
    await ctx.stop();
  });

  beforeEach(async () => {
    await clearDatabase();
    ctx.provider.profileCalls = 0;
    ctx.provider.rechargeCalls = 0;
  });

  it('does not call the provider twice for the same key and payload', async () => {
    const { apiKey } = await createClient();
    const connectionId = await createConnectedConnection(ctx.app, apiKey);

    const requests = Array.from({ length: 2 }, () =>
      request(ctx.app)
        .post('/v1/recharges')
        .set(auth(apiKey))
        .set('Idempotency-Key', 'same-order')
        .send({ connectionId, targetUid: '1234567', amount: 1000, clientReference: 'same-order' })
    );

    const [first, second] = await Promise.all(requests);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.data.id).toBe(second.body.data.id);
    expect(ctx.provider.profileCalls).toBe(1);
    expect(ctx.provider.rechargeCalls).toBe(1);
  });

  it('returns 409 for the same key with a different payload', async () => {
    const { apiKey } = await createClient();
    const connectionId = await createConnectedConnection(ctx.app, apiKey);

    await request(ctx.app)
      .post('/v1/recharges')
      .set(auth(apiKey))
      .set('Idempotency-Key', 'different-payload')
      .send({ connectionId, targetUid: '1234567', amount: 1000 })
      .expect(200);

    await request(ctx.app)
      .post('/v1/recharges')
      .set(auth(apiKey))
      .set('Idempotency-Key', 'different-payload')
      .send({ connectionId, targetUid: '1234567', amount: 2000 })
      .expect(409);

    expect(ctx.provider.profileCalls).toBe(1);
    expect(ctx.provider.rechargeCalls).toBe(1);
  });
});
