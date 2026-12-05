// Every token vault runs the vault contract: config, fake, secrets and sealed.
import { randomBytes } from 'node:crypto';
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { runContract } from '@launchwrighthq/kernel/testing';
import { FakeSecretsDriver, SealedBox, type SecretsManager } from '@launchwrighthq/secrets';
import { afterAll, beforeAll } from 'vitest';
import { ConfigTokenVault } from '../../src/bots/drivers/vault/config.mts';
import { FakeTokenVault } from '../../src/bots/drivers/vault/fake.mts';
import { SealedTokenVault } from '../../src/bots/drivers/vault/sealed.mts';
import { SecretsTokenVault } from '../../src/bots/drivers/vault/secrets.mts';
import { bots } from '../../src/schema.mts';
import { createTelegramTestDb, vaultContract } from '../../src/testing/index.mts';

let db: Db;
beforeAll(async () => {
  db = await createTelegramTestDb();
});
afterAll(async () => {
  await db.close();
});

const seeded = { id: 555555, name: 'brand', token: '555555:SEEDEDSEEDEDSEEDEDSEEDEDSEEDED' };
runContract(vaultContract(seeded), () => new ConfigTokenVault({ brand: seeded.token }));
runContract(vaultContract(seeded), () => new FakeTokenVault({ [seeded.id]: seeded.token }));
runContract(vaultContract(seeded), () => {
  const store = new FakeSecretsDriver({ values: { TELEGRAM_BOT_TOKEN_BRAND: seeded.token } });
  const secrets = { driver: () => store } as unknown as SecretsManager;
  return new SecretsTokenVault({}, () => secrets);
});
runContract(vaultContract(seeded), async () => {
  const box = new SealedBox({ key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') });
  await db.delete(bots);
  await db.insert(bots).values({ tenantId: DEFAULT_TENANT_ID, botId: seeded.id, name: seeded.name, kind: 'db' });
  const vault = new SealedTokenVault(() => db, () => box);
  await vault.store(seeded, seeded.token);
  return vault;
});
