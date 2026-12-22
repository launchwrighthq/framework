import { join } from 'node:path';
import { DB, dbProvider } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, BootError, createApp, provider } from '@launchwrighthq/kernel';
import { tmpDir } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { CONFIG_REGISTRY, type ConfigDocumentEntry, configProvider, configTables, DYNAMIC_CONFIG } from '../../src/index.mts';
import { BATCH_KEY, projectDocument, pythonEntries, writeDocument } from '../support/python-document.mts';
import { registry } from '../support/registry.mts';

/** Creates the config tables after `db` boots, and binds the project registry. */
const project = (tables: boolean) =>
  provider({
    name: 'app',
    requires: ['db'],
    register(app) {
      app.instance(CONFIG_REGISTRY, registry);
    },
    async boot(app) {
      if (tables) await createTables(app.get(DB), configTables);
    },
  });

const failure = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => undefined,
    (e: unknown) => e,
  );

describe('configProvider', () => {
  it('fails boot with BootError that names config.refreshMs when it is invalid', async () => {
    const error = await failure(
      (async () => {
        const app = createApp({ providers: [dbProvider, configProvider], config: { db: { driver: 'pglite' }, config: { refreshMs: -1 } }, env: 'production' });
        await app.boot();
      })(),
    );
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ context: { module: 'config', key: 'config.refreshMs', envFile: '.env.production' } });
  });

  it('fails boot with config.load when the tables are missing', async () => {
    const app = createApp({ providers: [dbProvider, project(false), configProvider], config: { db: { driver: 'pglite' } } });
    const error = await failure(app.boot());
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ code: 'config.load', context: { module: 'config', envFile: '.env' } });
    await app.shutdown();
  });

  it('binds DYNAMIC_CONFIG with the project registry and the machine id, and stops at shutdown', async () => {
    const app = createApp({
      providers: [dbProvider, project(true), configProvider],
      config: { db: { driver: 'pglite' }, config: { machineId: 'box-1', refreshMs: 0 } },
    });
    await app.boot();
    const config = app.get(DYNAMIC_CONFIG);
    expect(config.machineId).toBe('box-1');
    expect(config.get('abuse.signup_limit_per_hour')).toBe(20);
    await config.set('feed.mode', 'fast', 'ann', 'r');
    expect(config.get('feed.mode')).toBe('fast');
    expect(app.bindings().find((b) => b.token === 'config.registry')).toMatchObject({ boundBy: 'app' });
    await app.shutdown();
  });

  it('gives the service the custom scopes and the precedence of section config', async () => {
    const app = createApp({
      providers: [dbProvider, project(true), configProvider],
      config: { db: { driver: 'pglite' }, config: { refreshMs: 0, scopes: ['account'], precedence: ['account', 'machine', 'tenant', 'global'] } },
    });
    await app.boot();
    const config = app.get(DYNAMIC_CONFIG);
    expect(config.scopes).toEqual(['account']);
    expect(config.precedence).toEqual(['account', 'machine', 'tenant', 'environment', 'global']);
    await app.shutdown();
  });

  it('takes the environment of createApp, and config.environment wins over it', async () => {
    const environments: Array<string | undefined> = [];
    for (const section of [{}, { environment: 'blue' }]) {
      const app = createApp({ providers: [dbProvider, project(true), configProvider], config: { db: { driver: 'pglite' }, config: { refreshMs: 0, ...section } }, env: 'staging' });
      await app.boot();
      environments.push(app.get(DYNAMIC_CONFIG).environment);
      await app.shutdown();
    }
    expect(environments).toEqual(['staging', 'blue']);
  });

  it('fails boot with BootError that names config.precedence when it has no global scope', async () => {
    const error = await failure(
      (async () => {
        const app = createApp({ providers: [dbProvider, configProvider], config: { db: { driver: 'pglite' }, config: { precedence: ['machine', 'tenant'] } } });
        await app.boot();
      })(),
    );
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ context: { module: 'config', key: 'config.precedence' } });
  });
});

describe('configProvider with Python keys', () => {
  const apps: App[] = [];
  afterEach(async () => {
    for (const app of apps.splice(0)) await app.shutdown();
  });

  async function pythonApp(entries = pythonEntries): Promise<App> {
    const file = join(await tmpDir(), 'config.json');
    await writeDocument(file, projectDocument(registry, entries));
    const app = createApp({ providers: [dbProvider, project(true), configProvider], config: { db: { driver: 'pglite' }, config: { refreshMs: 0, scopes: ['account'], pythonKeys: ['app.keys'], document: file } } });
    apps.push(app);
    return app;
  }

  it('reads the Python keys of the config document at boot', async () => {
    const app = await pythonApp();
    await app.boot();
    const config = app.get(DYNAMIC_CONFIG);
    expect(config.get(BATCH_KEY)).toBe(8);
    await config.set('gpu.limit.sdxl', 5, 'ann', 'r');
    expect(config.get('gpu.limit.sdxl')).toBe(5);
    expect(app.get(CONFIG_REGISTRY)).toBe(registry);
  });

  it('fails boot with config.key.duplicate when Python declares a TS key', async () => {
    const secret: ConfigDocumentEntry = { ...(pythonEntries[0] as ConfigDocumentEntry), key: 'worker.api_key', module: 'worker', schema: { type: 'string' }, default: 'x' };
    const app = await pythonApp([secret]);
    const error = await failure(app.boot());
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ code: 'config.key.duplicate', context: { module: 'config', key: 'worker.api_key' } });
  });
});
