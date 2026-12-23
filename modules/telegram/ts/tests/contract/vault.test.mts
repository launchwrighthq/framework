// Every token vault runs the vault contract: config, fake, secrets and sealed.
import { randomBytes } from 'node:crypto';
import { type Db, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { runContract } from '@launchwrighthq/kernel/testing';
import { FakeSecretsDriver, SealedBox, type SecretsManager } from '@launchwrighthq/secrets';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

describe('SealedTokenVault.replace', () => {
  it('swaps the token only while the row holds the expected one', async () => {
    const box = new SealedBox({ key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') });
    const bot = { id: 666666, name: 'swap', tenantId: DEFAULT_TENANT_ID };
    const tokenOf = (letter: string) => `${bot.id}:${letter.repeat(32)}`;
    const vault = new SealedTokenVault(() => db, () => box);
    expect(await vault.replace(bot, tokenOf('A'), tokenOf('B'))).toBe(false);
    await db.insert(bots).values({ tenantId: bot.tenantId, botId: bot.id, name: bot.name, kind: 'db' });
    expect(await vault.replace(bot, tokenOf('A'), tokenOf('B'))).toBe(false);
    await vault.store(bot, tokenOf('A'));
    // Two replicas rotate from the same token: one wins.
    const wins = await Promise.all([vault.replace(bot, tokenOf('A'), tokenOf('B')), vault.replace(bot, tokenOf('A'), tokenOf('C'))]);
    expect(wins.filter(Boolean)).toHaveLength(1);
    const kept = tokenOf(wins[0] ? 'B' : 'C');
    expect(await vault.get(bot)).toBe(kept);
    expect(await vault.replace({ ...bot, tenantId: '00000000-0000-4000-8000-00000000000b' }, kept, tokenOf('A'))).toBe(false);
    await expect(vault.replace(bot, kept, `777777:${'D'.repeat(32)}`)).rejects.toMatchObject({ code: 'telegram.bots.token' });
    expect(await vault.get(bot)).toBe(kept);
  });
});
