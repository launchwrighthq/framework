import { describe, expect, it } from 'vitest';
import type { ModuleProcess } from '../../../src/services/module-processes.mts';
import { moduleSlices } from '../../../src/services/module-slices.mts';
import { fixtureEnv } from '../../support/modules.mts';

const ECHO: ModuleProcess = {
  module: 'echo',
  name: 'echo',
  surface: 'echo.echo',
  config: { runtime: 'node', command: 'echo', port: false, tunnel: 'never', when: 'always', optional: false, worker: false },
  tunnel: 'never',
  requires: ['kernel', 'base'],
};
const VALUES = { ECHO_TOKEN: 'echo-test-token', BASE_URL: 'http://127.0.0.1:1', API_SECRET: 'api-test-secret' };

describe('moduleSlices', () => {
  it('gives a module process the keys of its module and of the modules it requires', async () => {
    const slice = await moduleSlices('/project', [ECHO], fixtureEnv);
    expect(slice('echo.echo', VALUES)).toEqual({ ECHO_TOKEN: 'echo-test-token', BASE_URL: 'http://127.0.0.1:1' });
  });

  it('gives no key to a surface that is no module process', async () => {
    expect((await moduleSlices('/project', [ECHO], fixtureEnv))('api.api', VALUES)).toEqual({});
  });
});
