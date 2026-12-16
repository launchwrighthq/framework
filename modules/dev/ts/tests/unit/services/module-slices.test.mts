import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EnvKeyScope, EnvRegistry } from '@launchwrighthq/env';
import { tmpDir } from '@launchwrighthq/kernel/testing';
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

/** A project registry that declares `name` with `scope`. */
function projectWith(name: string, scope: EnvKeyScope): EnvRegistry {
  return { keys: [{ name, type: 'string', secret: true, required: false, summary: 'A key of the project', block: 'Project', scope }], environments: {} };
}

/** The fixture modules, with an echo env.toml that gives ECHO_TOKEN scope tool. */
async function toolEcho(): Promise<(m: string) => Promise<string | null>> {
  const file = join(await tmpDir(), 'env.toml');
  await writeFile(file, '[keys.ECHO_TOKEN]\ntype = "string"\nsecret = true\nblock = "Echo"\nsummary = "A tool key of the echo module"\nscope = "tool"\n');
  return async (m) => (m === 'echo' ? file : fixtureEnv(m));
}

describe('moduleSlices', () => {
  it('gives a module process the keys of its module and of the modules it requires', async () => {
    const slice = await moduleSlices('/project', [ECHO], fixtureEnv);
    expect(slice('echo.echo', VALUES)).toEqual({ ECHO_TOKEN: 'echo-test-token', BASE_URL: 'http://127.0.0.1:1' });
  });

  it('leaves out a key that the module gives scope tool, and keeps it when the project gives it scope app', async () => {
    const find = await toolEcho();
    expect((await moduleSlices('/project', [ECHO], find))('echo.echo', VALUES)).toEqual({ BASE_URL: 'http://127.0.0.1:1' });
    const slice = await moduleSlices('/project', [ECHO], find, projectWith('ECHO_TOKEN', 'app'));
    expect(slice('echo.echo', VALUES)).toEqual({ ECHO_TOKEN: 'echo-test-token', BASE_URL: 'http://127.0.0.1:1' });
  });

  it('leaves out a module key that the project gives scope tool', async () => {
    const slice = await moduleSlices('/project', [ECHO], fixtureEnv, projectWith('BASE_URL', 'tool'));
    expect(slice('echo.echo', VALUES)).toEqual({ ECHO_TOKEN: 'echo-test-token' });
  });

  it('gives no key to a surface that is no module process', async () => {
    expect((await moduleSlices('/project', [ECHO], fixtureEnv))('api.api', VALUES)).toEqual({});
  });
});
