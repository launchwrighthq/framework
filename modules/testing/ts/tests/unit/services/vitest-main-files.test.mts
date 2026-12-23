import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tmpDir } from '../../../src/services/tmp-dir.mts';
import { vitestMainFiles } from '../../../src/services/vitest-main-files.mts';

async function project(files: Record<string, string>): Promise<string> {
  const root = await tmpDir();
  for (const [path, text] of Object.entries({ 'package.json': '{ "name": "shop" }\n', ...files })) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

describe('vitestMainFiles', () => {
  it('names the plugin files of the preset for a project with no Vitest config', async () => {
    expect(vitestMainFiles(await project({}))).toEqual(['**/tests/vitest.plugins.mts']);
  });

  it('follows the config to its imports, its setup files and its global setup', async () => {
    const root = await project({
      'vitest.config.mts': [
        "import { defineConfig } from 'vitest/config';",
        "import { aliases } from './tools/aliases.mts';",
        "export default defineConfig({ resolve: { alias: aliases }, test: { setupFiles: ['./tests/setup.ts'], globalSetup: './tests/global-setup.ts' } });",
        '',
      ].join('\n'),
      'tools/aliases.mts': "export { aliases } from './alias-table.mts';\n",
      'tools/alias-table.mts': 'export const aliases = {};\n',
      'tools/unused.mts': 'export {};\n',
      'tests/setup.ts': 'export {};\n',
      'tests/global-setup.ts': 'export default () => {};\n',
    });
    expect(vitestMainFiles(root)).toEqual([
      'tests/global-setup.ts',
      'tests/setup.ts',
      'tools/alias-table.mts',
      'tools/aliases.mts',
      'vitest.config.mts',
      '**/tests/vitest.plugins.mts',
    ]);
  });

  it('reads the config of each workspace package and leaves out a file above the project', async () => {
    const root = await project({
      'pnpm-workspace.yaml': 'packages:\n  - apps/*\n',
      'apps/web/package.json': '{ "name": "web" }\n',
      'apps/web/vitest.config.ts': "import '../../../outside.mts';\nexport default {};\n",
    });
    expect(vitestMainFiles(root)).toEqual(['apps/web/vitest.config.ts', '**/tests/vitest.plugins.mts']);
  });
});
