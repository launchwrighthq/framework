import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { listModules, readModuleManifest } from '../../src/registry.mts';
import { checkRoles } from '../../src/services/roles.mts';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

describe('checkRoles', () => {
  it('finds no role finding on the framework modules', async () => {
    const lines: string[] = [];
    for (const name of await listModules(ROOT)) {
      const dir = join(ROOT, 'modules', name);
      for (const f of await checkRoles(dir, await readModuleManifest(dir))) lines.push(`modules/${name}/${f.file} ${f.rule} ${f.message}`);
    }
    expect(lines).toEqual([]);
  });
});
