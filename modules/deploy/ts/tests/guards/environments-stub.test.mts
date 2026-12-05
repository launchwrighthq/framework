import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseEnvironments } from '../../src/index.mts';

/** The environments file that `lw new` and `lw add deploy` write, with the project name filled in. */
const STUB = join(import.meta.dirname, '..', '..', '..', 'stubs', 'deploy', 'environments.toml');

describe('the environments stub of a new project', () => {
  it('parses to a production environment with no branch, so no push deploys it', () => {
    const file = parseEnvironments(readFileSync(STUB, 'utf8').replaceAll('__NAME__', 'acme'));
    expect(Object.keys(file.environments)).toEqual(['production']);
    const production = file.environments.production;
    expect(production?.branch).toBeUndefined();
    expect(production?.steps.map((s) => s.kind)).toEqual(['images', 'migrate', 'release', 'verify']);
  });
});
