import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { renderModuleTable, spliceModuleTable, syncReadme } from '../../../docs/readme-modules.mts';
import { DOCS_URL } from '../../../docs/site-url.mts';
import { alphaWith } from './support/module-source.mts';

const FRAME = (body: string) => `intro\n\n<!-- lw-docs:modules:start -->\n${body}<!-- lw-docs:modules:end -->\n\nouter\n`;

async function repo(summary: string): Promise<string> {
  const root = await tmpDir();
  for (const name of ['beta', 'alpha']) {
    const dir = join(root, 'modules', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'module.toml'), `name = "${name}"\nsummary = "${name === 'alpha' ? summary : 'Beta'}"\nrole = "shared"\n`);
    writeFileSync(join(dir, 'README.md'), '');
  }
  writeFileSync(join(root, 'README.md'), FRAME(''));
  return root;
}

describe('renderModuleTable', () => {
  it('writes sorted rows with docs links', () => {
    const lines = renderModuleTable([{ ...alphaWith([]), name: 'beta', summary: 'B' }, alphaWith([])]).split('\n');
    expect(lines[0]).toBe('| Module | Role | What it gives | Docs |');
    expect(lines.slice(2)).toEqual([
      `| [alpha](modules/alpha/) | shared | Alpha fixture module | [docs](${DOCS_URL}reference/modules/alpha) |`,
      `| [beta](modules/beta/) | shared | B | [docs](${DOCS_URL}reference/modules/beta) |`,
    ]);
  });
  it('escapes a pipe in a summary', () => {
    expect(renderModuleTable([{ ...alphaWith([]), summary: 'a | b' }])).toContain('| a \\| b |');
  });
});

describe('spliceModuleTable', () => {
  it('names the missing end marker', () => {
    expect(() => spliceModuleTable('<!-- lw-docs:modules:start -->\n', 'T')).toThrow(/lw-docs:modules:end/);
  });
  it('keeps the text outside the markers', () => {
    expect(spliceModuleTable(FRAME(''), 'T')).toBe(FRAME('T\n'));
  });
});

describe('syncReadme', () => {
  it('writes the table, then reports no change', async () => {
    const root = await repo('One');
    expect(await syncReadme(root, false)).toEqual(['README.md']);
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toContain('| [alpha](modules/alpha/) | shared | One |');
    expect(await syncReadme(root, true)).toEqual([]);
  });
  it('reports README.md in check mode when a summary changes', async () => {
    const root = await repo('One');
    await syncReadme(root, false);
    writeFileSync(join(root, 'modules/alpha/module.toml'), 'name = "alpha"\nsummary = "Two"\nrole = "shared"\n');
    expect(await syncReadme(root, true)).toEqual(['README.md']);
    expect(readFileSync(join(root, 'README.md'), 'utf8')).toContain('One');
  });
});
