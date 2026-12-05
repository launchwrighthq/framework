import { existsSync } from 'node:fs';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { LEGACY_LOCK, removeLegacyInstall } from '../../../src/services/engine.mts';

async function write(root: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text);
}

describe('removeLegacyInstall', () => {
  it('removes each file and link of the old lock, the lock and the folders it empties', async () => {
    const root = await tmpDir();
    await write(root, '.claude/hooks/lw/run.sh', 'exit 0\n');
    await write(root, '.claude/hooks/lw/tools/spec2html.mts', '');
    await write(root, '.claude/settings.json', '{}\n');
    await mkdir(join(root, '.agents/skills'), { recursive: true });
    await symlink('../../.claude/skills/lw-land', join(root, '.agents/skills/lw-land'));
    const lock = { files: [LEGACY_LOCK, '.claude/hooks/lw/run.sh', '.claude/hooks/lw/tools/spec2html.mts', '.claude/hooks/lw/gone.mjs', '../outside'], links: ['.agents/skills/lw-land'] };
    await write(root, LEGACY_LOCK, JSON.stringify(lock));
    expect(removeLegacyInstall(root)).toEqual(['.claude/hooks/lw/run.sh', '.claude/hooks/lw/tools/spec2html.mts', '.agents/skills/lw-land', LEGACY_LOCK]);
    expect(existsSync(join(root, '.claude/hooks'))).toBe(false);
    expect(existsSync(join(root, '.agents'))).toBe(false);
    expect(existsSync(join(root, '.claude/settings.json'))).toBe(true);
  });

  it('refuses an entry under a symlinked folder that leaves the project and removes nothing', async () => {
    const root = await tmpDir();
    const outside = await tmpDir();
    await write(outside, 'run.sh', 'exit 0\n');
    await write(root, '.claude/settings.json', '{}\n');
    await mkdir(join(root, '.claude/hooks'), { recursive: true });
    await symlink(outside, join(root, '.claude/hooks/lw'));
    const lock = { files: ['.claude/settings.json', '.claude/hooks/lw/run.sh'], links: [] };
    await write(root, LEGACY_LOCK, JSON.stringify(lock));
    expect(() => removeLegacyInstall(root)).toThrow('.claude/hooks/lw/run.sh resolves outside the project; remove it by hand');
    expect(existsSync(join(outside, 'run.sh'))).toBe(true);
    expect(existsSync(join(root, '.claude/settings.json'))).toBe(true);
    expect(existsSync(join(root, LEGACY_LOCK))).toBe(true);
  });

  it('refuses an entry under a linked folder that leaves its old installer folder and removes nothing', async () => {
    const root = await tmpDir();
    await write(root, 'src/main.ts', 'export {};\n');
    await write(root, '.claude/settings.json', '{}\n');
    await symlink('../src', join(root, '.claude/code'));
    const lock = { files: ['.claude/settings.json', '.claude/code/main.ts'], links: [] };
    await write(root, LEGACY_LOCK, JSON.stringify(lock));
    expect(() => removeLegacyInstall(root)).toThrow('.claude/code/main.ts resolves outside .claude/; remove it by hand');
    expect(existsSync(join(root, 'src/main.ts'))).toBe(true);
    expect(existsSync(join(root, '.claude/settings.json'))).toBe(true);
    expect(existsSync(join(root, LEGACY_LOCK))).toBe(true);
  });

  it('keeps an entry outside the folders that the old installer wrote', async () => {
    const root = await tmpDir();
    await write(root, 'docs/notes.md', '# Notes\n');
    await write(root, '.claude/hooks/lw/run.sh', 'exit 0\n');
    const lock = { files: ['docs/notes.md', '.claude/hooks/lw/run.sh'], links: [] };
    await write(root, LEGACY_LOCK, JSON.stringify(lock));
    expect(removeLegacyInstall(root)).toEqual(['.claude/hooks/lw/run.sh', LEGACY_LOCK]);
    expect(existsSync(join(root, 'docs/notes.md'))).toBe(true);
  });

  it('does nothing in a project without the old lock', async () => {
    expect(removeLegacyInstall(await tmpDir())).toEqual([]);
  });

  it('names the lock when it is not JSON', async () => {
    const root = await tmpDir();
    await write(root, LEGACY_LOCK, '{');
    expect(() => removeLegacyInstall(root)).toThrow(`${LEGACY_LOCK} is not valid JSON; delete it and run lw harness sync`);
  });
});
