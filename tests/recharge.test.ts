import request from 'supertest';
import {
  auth,
  clearDatabase,
  createClient,
  createConnectedConnection,
  startTestApp
} from './test-utils.js';

describe('recharge API', () => {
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

  it('creates a successful recharge with the mock provider', async () => {
    const { apiKey } = await createClient();
    const connectionId = await createConnectedConnection(ctx.app, apiKey);

    const response = await request(ctx.app)
      .post('/v1/recharges')
      .set(auth(apiKey))
      .set('Idempotency-Key', 'order-1')
      .send({ connectionId, targetUid: '1234567', amount: 1000, clientReference: 'order_1' })
      .expect(200);

    expect(response.body.data.status).toBe('succeeded');
    expect(response.body.data.id).toMatch(/^rch_/);
    expect(ctx.provider.profileCalls).toBe(1);
    expect(ctx.provider.rechargeCalls).toBe(1);
  });

  it('fails before recharge when the target user is missing', async () => {
    const { apiKey } = await createClient();
    const connectionId = await createConnectedConnection(ctx.app, apiKey);

    const response = await request(ctx.app)
      .post('/v1/recharges')
      .set(auth(apiKey))
      .set('Idempotency-Key', 'order-invalid-target')
      .send({ connectionId, targetUid: '0000000', amount: 1000, clientReference: 'order_invalid' })
      .expect(200);

    expect(response.body.data.status).toBe('failed');
    expect(response.body.data.errorCode).toBe('TARGET_USER_NOT_FOUND');
    expect(ctx.provider.profileCalls).toBe(1);
    expect(ctx.provider.rechargeCalls).toBe(0);
  });

  it('does not let one client recharge through another client connection', async () => {
    const first = await createClient('First Client');
    const second = await createClient('Second Client');
    const connectionId = await createConnectedConnection(ctx.app, first.apiKey);

    await request(ctx.app)
      .post('/v1/recharges')
      .set(auth(second.apiKey))
      .set('Idempotency-Key', 'order-cross-client')
      .send({ connectionId, targetUid: '1234567', amount: 1000 })
      .expect(404);

    expect(ctx.provider.rechargeCalls).toBe(0);
  });

  it('stores unknown status for mock timeout', async () => {
    const { apiKey } = await createClient();
    const connectionId = await createConnectedConnection(ctx.app, apiKey);

    const response = await request(ctx.app)
      .post('/v1/recharges')
      .set(auth(apiKey))
      .set('Idempotency-Key', 'order-timeout')
      .send({ connectionId, targetUid: '9999999', amount: 1000 })
      .expect(200);

    expect(response.body.data.status).toBe('unknown');
    expect(response.body.data.errorCode).toBe('TIMEOUT');
    expect(ctx.provider.profileCalls).toBe(1);
  });

  it('does not retry an unknown recharge automatically', async () => {
    const { apiKey } = await createClient();
    const connectionId = await createConnectedConnection(ctx.app, apiKey);

    const first = await request(ctx.app)
      .post('/v1/recharges')
      .set(auth(apiKey))
      .set('Idempotency-Key', 'order-timeout-repeat')
      .send({ connectionId, targetUid: '9999999', amount: 1000 })
      .expect(200);

    const second = await request(ctx.app)
      .post('/v1/recharges')
      .set(auth(apiKey))
      .set('Idempotency-Key', 'order-timeout-repeat')
      .send({ connectionId, targetUid: '9999999', amount: 1000 })
      .expect(200);

    expect(first.body.data.status).toBe('unknown');
    expect(second.body.data.id).toBe(first.body.data.id);
    expect(ctx.provider.profileCalls).toBe(1);
    expect(ctx.provider.rechargeCalls).toBe(1);
  });
});
