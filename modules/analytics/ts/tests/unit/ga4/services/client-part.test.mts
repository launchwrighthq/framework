import { createApp, jsonLogger, provider, type Token } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { ga4Config, ga4PublicSettings } from '../../../../src/ga4/index.mts';
import { addGa4SettingsPart } from '../../../../src/ga4/services/client-part.mts';

// The client module builds its part list token from this global symbol.
const PARTS: Token<ReadonlyArray<{ name: string; value: unknown }>> = { key: Symbol.for('launchwright.client.settingsParts'), name: 'client.settingsParts' };
const quiet = jsonLogger({ write: () => undefined });

async function bootWith(raw: unknown, earlier: Array<{ name: string; value: unknown }> = []) {
  const cfg = ga4Config.parse(raw);
  const app = createApp({
    providers: [
      provider({
        name: 'parts',
        register(a) {
          if (earlier.length > 0) a.instance(PARTS, earlier);
          addGa4SettingsPart(a, cfg);
        },
      }),
    ],
    config: {},
    logger: quiet,
  });
  await app.boot();
  return { app, cfg };
}

describe('addGa4SettingsPart', () => {
  it('appends the ga4 part to the client settings parts', async () => {
    const { app, cfg } = await bootWith({ measurementId: 'G-ABC1234567' }, [{ name: 'other', value: 1 }]);
    expect(app.get(PARTS)).toEqual([
      { name: 'other', value: 1 },
      { name: 'ga4', value: ga4PublicSettings(cfg) },
    ]);
  });

  it('adds no part when the section has no tag', async () => {
    const { app } = await bootWith({});
    expect(app.has(PARTS)).toBe(false);
  });
});
