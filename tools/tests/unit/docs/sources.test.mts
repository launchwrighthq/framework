import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listModules, readModule } from '../../../docs/sources.mts';

const MINI = resolve(import.meta.dirname, '../../../fixtures/docs/mini-repo');

describe('listModules', () => {
  it('lists module folders in sorted order', () => {
    expect(listModules(MINI)).toEqual(['alpha', 'beta']);
  });
});

describe('readModule', () => {
  it('reads the manifest and the env keys', async () => {
    const alpha = await readModule(MINI, 'alpha');
    expect(alpha).toMatchObject({
      name: 'alpha',
      summary: 'Alpha fixture module',
      requires: ['kernel'],
      optional: [],
      languages: ['ts', 'py'],
      tables: ['alpha.items'],
      commands: ['lw alpha run'],
    });
    expect(alpha.env).toEqual([
      { name: 'ALPHA_URL', type: 'url', required: false, secret: true, apps: ['api'], summary: 'URL of the alpha service' },
    ]);
    expect(alpha.configFile).toBe(resolve(MINI, 'modules/alpha/ts/src/config.mts'));
  });
  it('gives no config file for a module without ts', async () => {
    const beta = await readModule(MINI, 'beta');
    expect([beta.configFile, beta.env]).toEqual([null, []]);
  });
});
