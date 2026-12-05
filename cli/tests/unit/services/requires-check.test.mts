import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { checkModuleRequires } from '../../../src/services/requires-check.mts';

async function project(modules: string): Promise<string> {
  const root = await tmpDir();
  await writeFile(join(root, 'launchwright.config.ts'), `export default { name: 'requires', modules: { ${modules} } };\n`);
  return root;
}

describe('checkModuleRequires', () => {
  it('warns about each listed module whose required modules the project does not list', async () => {
    const root = await project('db: {}, ratelimit: {}, queue: {}');
    expect(await checkModuleRequires(root)).toEqual([
      {
        file: 'launchwright.config.ts',
        rule: 'modules.requires',
        level: 'warning',
        message: 'module ratelimit requires http, cache, which the project does not list; apps that use them need lw add http and lw add cache',
      },
    ]);
  });

  it('names one missing module in the singular', async () => {
    expect((await checkModuleRequires(await project('queue: {}'))).map((f) => f.message)).toEqual([
      'module queue requires db, which the project does not list; apps that use it need lw add db',
    ]);
  });

  it('gives no finding when every required module is listed or core', async () => {
    expect(await checkModuleRequires(await project('db: {}, http: {}, cache: {}, ratelimit: {}'))).toEqual([]);
  });

  it('gives no finding for a module outside the catalogue', async () => {
    expect(await checkModuleRequires(await project('billing: {}'))).toEqual([]);
  });
});
