import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpDir } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { checkSkill, installSkill, packageSkillFile, SKILL_NAME, skillCopyFile, type SkillIo } from '../../../src/services/tailnet-skill.mts';

function io(): SkillIo & { lines: string[]; errors: string[] } {
  const lines: string[] = [];
  const errors: string[] = [];
  return { command: 'lw-tailnet', out: (l) => lines.push(l), err: (l) => errors.push(l), lines, errors };
}

describe('packageSkillFile', () => {
  it('finds the skill next to ts/ in the framework repo', () => {
    const file = packageSkillFile();
    expect(file.endsWith(join('modules', 'tunnel', 'harness', 'skills', SKILL_NAME, 'SKILL.md'))).toBe(true);
    expect(existsSync(file)).toBe(true);
  });

  it('prefers the copy at the root of a published package', async () => {
    const pkg = await tmpDir();
    const published = join(pkg, 'harness', 'skills', SKILL_NAME, 'SKILL.md');
    await mkdir(join(pkg, 'harness', 'skills', SKILL_NAME), { recursive: true });
    await writeFile(published, 'published\n');
    expect(packageSkillFile(pathToFileURL(join(pkg, 'src', 'services', 'tailnet-skill.mjs')))).toBe(published);
  });
});

describe('installSkill', () => {
  it('writes the package skill into the skills folder', async () => {
    const folder = join(await tmpDir(), 'skills');
    const o = io();
    expect(await installSkill(o, folder)).toBe(0);
    expect(await readFile(skillCopyFile(folder), 'utf8')).toBe(await readFile(packageSkillFile(), 'utf8'));
    expect(o.lines).toEqual([`wrote ${join(folder, SKILL_NAME, 'SKILL.md')}`]);
  });

  it('fails with tunnel.skill.source when the package skill is missing', async () => {
    const dir = await tmpDir();
    await expect(installSkill(io(), join(dir, 'skills'), join(dir, 'none.md'))).rejects.toMatchObject({ code: 'tunnel.skill.source' });
    expect(existsSync(join(dir, 'skills'))).toBe(false);
  });
});

describe('checkSkill', () => {
  it('exits 0 for a copy that equals the package skill', async () => {
    const folder = join(await tmpDir(), 'skills');
    await installSkill(io(), folder);
    const o = io();
    expect(await checkSkill(o, folder)).toBe(0);
    expect(o.lines).toEqual([`ok    ${skillCopyFile(folder)}`]);
  });

  it('exits 1 and names the file after one changed byte', async () => {
    const folder = join(await tmpDir(), 'skills');
    await installSkill(io(), folder);
    const text = await readFile(skillCopyFile(folder), 'utf8');
    await writeFile(skillCopyFile(folder), `${text.slice(0, -1)}!`);
    const o = io();
    expect(await checkSkill(o, folder)).toBe(1);
    expect(o.errors).toEqual([`fail  ${skillCopyFile(folder)} differs from the package skill. Run lw-tailnet skill install ${folder}`]);
  });

  it('exits 1 and names the file when the copy is missing', async () => {
    const folder = join(await tmpDir(), 'skills');
    const o = io();
    expect(await checkSkill(o, folder)).toBe(1);
    expect(o.errors).toEqual([`fail  ${skillCopyFile(folder)} is missing. Run lw-tailnet skill install ${folder}`]);
  });
});
