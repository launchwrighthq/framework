import { readFile, stat } from 'node:fs/promises';
import { devStamp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { moduleConfig, writeModuleConfig } from '../../../src/services/module-config.mts';
import type { ModuleProcess } from '../../../src/services/module-processes.mts';
import { PRIVATE_FILE_MODE } from '../../support/host.mts';
import { tempDir } from '../../support/project.mts';

const BROKER: ModuleProcess = {
  module: 'gpu',
  name: 'broker',
  surface: 'gpu.broker',
  config: { runtime: 'python', command: 'lw-gpu-broker --config {config}', port: true, tunnel: 'never', when: 'always', optional: false, worker: false },
  tunnel: 'never',
  requires: ['kernel', 'db', 'queue'],
};
const STAMP = devStamp(new Date('2026-11-19T00:00:00.000Z'));
const DB_URL = 'postgres://lw:lw@127.0.0.1:5432/shop';

describe('moduleConfig', () => {
  it('holds the sections of the module and of the modules it requires, and the stamp', () => {
    const config = { modules: { gpu: { budget: { daily: 20 } }, queue: {}, mail: {} }, gpu: { placement: { intervalSeconds: 30 } }, db: { url: DB_URL } };
    expect(moduleConfig(config, BROKER, {}, STAMP)).toEqual({
      gpu: { budget: { daily: 20 }, placement: { intervalSeconds: 30 } },
      db: { url: DB_URL },
      queue: {},
      stamp: STAMP,
    });
  });

  it('takes the database DB_URL of a pg db section from DATABASE_URL of the env file', () => {
    const config = { modules: { db: { driver: 'pg' } } };
    expect(moduleConfig(config, BROKER, { DATABASE_URL: DB_URL }, STAMP).db).toEqual({ driver: 'pg', url: DB_URL });
    expect(moduleConfig({}, BROKER, { DATABASE_URL: DB_URL }, STAMP).db).toEqual({ url: DB_URL });
    expect(moduleConfig({ db: { driver: 'pglite' } }, BROKER, { DATABASE_URL: DB_URL }, STAMP).db).toEqual({ driver: 'pglite' });
  });
});

describe('writeModuleConfig', () => {
  it('writes the config as JSON with mode 0600', async () => {
    const dir = await tempDir();
    const file = await writeModuleConfig(dir, 'gpu.broker', { gpu: {} });
    expect([JSON.parse(await readFile(file, 'utf8')), (await stat(file)).mode & 0o777]).toEqual([{ gpu: {} }, PRIVATE_FILE_MODE]);
  });
});
