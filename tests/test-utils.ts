import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { ClientModel } from '../src/models/client.model.js';
import { generateClientApiKey } from '../src/utils/api-key.js';
import { MockXenaProvider } from '../src/providers/mock-xena.provider.js';
import { XenaProvider } from '../src/providers/xena.types.js';
import { clearRateLimitBuckets } from '../src/middleware/rate-limit.js';

export async function startTestApp(provider: XenaProvider = new MockXenaProvider()) {
  const mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('xena_recharge_adapter_test'));
  await Promise.all(Object.values(mongoose.models).map((model) => model.syncIndexes()));
  const app = createApp(provider);
  return {
    app,
    provider: provider as MockXenaProvider,
    async stop() {
      await mongoose.disconnect();
      await mongo.stop();
    }
  };
}

export async function clearDatabase(): Promise<void> {
  clearRateLimitBuckets();
  await Promise.all(Object.values(mongoose.models).map((model) => model.deleteMany({})));
}

export async function createClient(name = 'Test Client') {
  const generated = generateClientApiKey();
  const client = await ClientModel.create({
    name,
    apiKeyHash: generated.hash,
    apiKeyPrefix: generated.prefix,
    status: 'active'
  });
  return { client, apiKey: generated.apiKey };
}

export function auth(apiKey: string): { Authorization: string } {
  return { Authorization: `Bearer ${apiKey}` };
}

export async function createConnectedConnection(app: ReturnType<typeof createApp>, apiKey: string) {
  const challenge = await request(app)
    .post('/v1/connections/challenge')
    .set(auth(apiKey))
    .send({
      displayName: 'Main agency account',
      username: 'agency@example.test',
      password: 'pw-secret'
    })
    .expect(200);

  const connectionId = challenge.body.data.connectionId as string;
  await request(app)
    .post('/v1/connections/verify')
    .set(auth(apiKey))
    .send({ connectionId, code: '1234' })
    .expect(200);

  return connectionId;
}
