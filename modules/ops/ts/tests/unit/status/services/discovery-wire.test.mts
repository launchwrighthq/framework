import { dbProvider } from '@launchwrighthq/db';
import { type App, createApp, jsonLogger, z } from '@launchwrighthq/kernel';
import { queueProvider } from '@launchwrighthq/queue';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';
import { OPS_STATUS, opsProvider } from '../../../../src/index.mts';
import { defineStatusProbe, opsStatusAdaptersProvider, opsStatusProvider } from '../../../../src/status/index.mts';

const apps: App[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.shutdown();
});

const acme = defineStatusProbe({ name: 'acme', capabilities: ['auth'], config: z.object({}), probe: async () => ({ ok: true, detail: 'ok' }) });

async function boot(extra: Record<string, unknown>, opsStatus: Record<string, unknown> = {}): Promise<App> {
  const app = createApp({
    providers: [dbProvider, queueProvider, secretsProvider, opsProvider, opsStatusProvider, opsStatusAdaptersProvider({ probes: [acme], sources: [] })],
    config: {
      db: { driver: 'pglite' },
      queue: { default: 'fake' },
      secrets: { default: 'fake', drivers: { fake: { values: {} } } },
      ops: { alerts: { default: 'fake' }, status: { drivers: { fake: {} } } },
      opsStatus: { chatId: '-1001', botToken: { secret: 'TG_STATUS_TOKEN' }, ...opsStatus },
      ...extra,
    },
    logger: jsonLogger({ write: () => undefined }),
  });
  apps.push(app);
  await app.boot();
  return app;
}

describe('withDiscovery', () => {
  it('adds the discovered accounts and the project probes to the probe manager at boot', async () => {
    const app = await boot({ gpu: { fleet: { drivers: { vast: { apiKey: 'vast-fake-value' } } } } });
    expect(app.get(OPS_STATUS).configured()).toEqual(['acme', 'fake', 'vast/gpu']);
  });

  it('leaves the discovered accounts out with discover false and drops the skipped names', async () => {
    const app = await boot({ gpu: { fleet: { drivers: { vast: { apiKey: 'vast-fake-value' } } } } }, { discover: false, skip: ['fake'] });
    expect(app.get(OPS_STATUS).configured()).toEqual(['acme']);
  });
});
