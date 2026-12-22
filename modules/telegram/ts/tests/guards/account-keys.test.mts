// The keys of an owner account in env.toml. The scope decides that a release env refuses them.
import { fileURLToPath } from 'node:url';
import { readTomlOrNull } from '@launchwrighthq/kernel/fs';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_FIELDS } from '../../src/bots/services/setup/accounts.mts';

const ENV_TOML = fileURLToPath(new URL('../../../env.toml', import.meta.url));

describe('TELEGRAM_ACCOUNT keys', () => {
  it.each(ACCOUNT_FIELDS)('declares the %s key as an operator key of no app', async (field) => {
    const { families } = (await readTomlOrNull(ENV_TOML)) as { families: Record<string, object> };
    expect(families[`TELEGRAM_ACCOUNT_<LABEL>_${field}`]).toMatchObject({ scope: 'operator', apps: [], required: false, secret: field !== 'APP' });
  });
});
