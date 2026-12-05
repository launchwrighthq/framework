import { chmod } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { typecheckFailures } from '../../../src/services/typecheck.mts';
import { labProject, makeMeta } from '../../support/lab-project.mts';

/** A project whose `node_modules/.bin/tsc` runs the TypeScript of this package. */
async function tsProject(variant: string): Promise<string> {
  const tscBin = join(dirname(dirname(createRequire(import.meta.url).resolve('typescript'))), 'bin', 'tsc');
  const root = await labProject({
    'tsconfig.json': { compilerOptions: { strict: true, target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', types: [], skipLibCheck: true } },
    'node_modules/.bin/tsc': `#!/bin/sh\nexec "${process.execPath}" "${tscBin}" "$@"\n`,
    'lab/feed/meta.json': makeMeta(),
    'lab/feed/variants/current.mts': variant,
  });
  await chmod(join(root, 'node_modules/.bin/tsc'), 0o755);
  return root;
}

describe('typecheckFailures', () => {
  it('passes a variant without type errors', async () => {
    const root = await tsProject('export const rows: number = 1;\n');
    expect(await typecheckFailures(root, [{ slug: 'feed', type: 'data' }], 'apps/client/vite.config.ts')).toEqual([]);
  });

  it('names the experiment and the error of a bad variant', async () => {
    const root = await tsProject("export const rows: number = 'one';\n");
    const failures = await typecheckFailures(root, [{ slug: 'feed', type: 'data' }], 'apps/client/vite.config.ts');
    expect(failures.map((f) => [f.slug, f.message])).toEqual([['feed', expect.stringMatching(/^type check failed: lab\/feed\/variants\/current.mts\(1,14\): error TS2322: /)]]);
  });
});
