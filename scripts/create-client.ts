import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { ClientModel } from '../src/models/client.model.js';
import { generateClientApiKey } from '../src/utils/api-key.js';

function readName(): string {
  const nameIndex = process.argv.indexOf('--name');
  if (nameIndex >= 0) return process.argv[nameIndex + 1] ?? '';
  return process.argv.slice(2).join(' ');
}

async function main(): Promise<void> {
  const name = readName().trim();
  if (!name) {
    console.error('Usage: npm run create-client -- --name "Client Name"');
    process.exit(1);
  }

  await connectDatabase();
  const generated = generateClientApiKey();
  const client = await ClientModel.create({
    name,
    apiKeyHash: generated.hash,
    apiKeyPrefix: generated.prefix,
    status: 'active'
  });

  console.log(JSON.stringify(
    {
      clientId: client.publicId,
      name: client.name,
      apiKeyPrefix: generated.prefix,
      apiKey: generated.apiKey
    },
    null,
    2
  ));
  await disconnectDatabase();
}

main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  await disconnectDatabase().catch(() => undefined);
  process.exit(1);
});
