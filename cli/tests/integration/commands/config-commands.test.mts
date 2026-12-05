import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pythonCommandSpecs } from '../../../src/commands/python.mts';
import { loadProject } from '../../../src/loader.mts';
import { cachedCommands } from '../../../src/project-data.mts';
import { fixtureCopy } from '../../support/cli.mts';

const config = (word: string): string =>
  `import { defineConfig } from '@launchwrighthq/kernel';\nexport default defineConfig({ name: 'cmdproject', cli: { commands: { '${word} svc': { app: 'reports', command: 'acme-svc' } } } });\n`;

describe('configCommandSpecs', () => {
  it('loads a changed config before it registers the project commands', async () => {
    const root = await fixtureCopy('lw-config-commands', [], config('acme'));
    const { specs } = await pythonCommandSpecs(root, new Set());
    expect(specs.map((s) => s.name)).toEqual(['acme svc']);
    expect(await cachedCommands(root)).toEqual({ fresh: true, commands: [{ name: 'acme svc', app: 'reports', command: 'acme-svc' }] });
  });

  it('leaves the config of a later load in the same process unchanged', async () => {
    const root = await fixtureCopy('lw-config-commands-edit', [], config('acme'));
    await pythonCommandSpecs(root, new Set());
    await writeFile(join(root, 'launchwright.config.ts'), config('ops'));
    const cli = (await loadProject(root)).sections.cli as { commands: Record<string, unknown> };
    expect(Object.keys(cli.commands)).toEqual(['ops svc']);
  });
});
