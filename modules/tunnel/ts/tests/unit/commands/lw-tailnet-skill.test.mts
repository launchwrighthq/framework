import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { lwTailnet } from '../../../src/commands/lw-tailnet.mts';
import { packageSkillFile, skillCopyFile } from '../../../src/services/tailnet-skill.mts';
import { fakeTailnetDeps } from '../../../src/testing/index.mts';

/** `lw-tailnet` on a fake machine with no project. */
async function machine() {
  const dir = await tmpDir();
  const fake = fakeTailnetDeps(join(dir, 'machine'), { env: { DEV_TAILNET_DIR: join(dir, 'tailnet') } });
  const out: string[] = [];
  const err: string[] = [];
  const run = (...argv: string[]): Promise<number> => lwTailnet(argv, { out: (l) => out.push(l), err: (l) => err.push(l), deps: fake.deps });
  return { run, out, err, folder: join(dir, 'skills') };
}

describe('skillCommand', () => {
  it('installs the package skill, then checks the copy', async () => {
    const m = await machine();
    expect(await m.run('skill', 'install', m.folder)).toBe(0);
    expect(await readFile(skillCopyFile(m.folder), 'utf8')).toBe(await readFile(packageSkillFile(), 'utf8'));
    expect(await m.run('skill', 'check', m.folder)).toBe(0);
  });

  it('exits 1 from check after one changed byte of the copy', async () => {
    const m = await machine();
    await m.run('skill', 'install', m.folder);
    const text = await readFile(skillCopyFile(m.folder), 'utf8');
    await writeFile(skillCopyFile(m.folder), `x${text.slice(1)}`);
    expect(await m.run('skill', 'check', m.folder)).toBe(1);
    expect(m.err).toEqual([`fail  ${skillCopyFile(m.folder)} differs from the package skill. Run lw-tailnet skill install ${m.folder}`]);
  });

  it.each([
    ['no action', []],
    ['an unknown action', ['sync', '/skills']],
    ['no folder', ['install']],
    ['two folders', ['check', '/a', '/b']],
  ])('exits 2 and names the form for %s', async (_what, words) => {
    const m = await machine();
    expect(await m.run('skill', ...words)).toBe(2);
    expect(m.err).toEqual(['lw-tailnet skill: usage: lw-tailnet skill install|check <folder>']);
  });
});
