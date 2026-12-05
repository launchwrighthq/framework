import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { drop, pick, ship } from '../../../src/services/status.mts';
import { fakeGit, labProject, makeMeta, readJson } from '../../support/lab-project.mts';

const META = 'lab/pricing/meta.json';

describe('pick', () => {
  it('writes picked, the variants and the note', async () => {
    const root = await labProject({ [META]: makeMeta() });
    await pick(root, 'pricing', ['a', 'current'], { note: 'layout of a' });
    expect(await readJson(root, META)).toMatchObject({ status: 'picked', picked: ['a', 'current'], note: 'layout of a' });
  });

  it('replaces an earlier pick and its note', async () => {
    const root = await labProject({ [META]: makeMeta({ status: 'picked', picked: ['a'], note: 'old' }) });
    await pick(root, 'pricing', ['current']);
    const meta = await readJson(root, META);
    expect(meta.picked).toEqual(['current']);
    expect(meta).not.toHaveProperty('note');
  });

  it('refuses an unknown variant and lists the ids', async () => {
    const root = await labProject({ [META]: makeMeta() });
    await expect(pick(root, 'pricing', ['z'])).rejects.toThrow('lab/pricing has no variant z. The variants are current, a.');
  });

  it('checks a ui pick against the variants folder', async () => {
    const root = await labProject({ [META]: { title: 'P', type: 'ui', status: 'open', question: 'Q?' }, 'lab/pricing/variants/b.tsx': '' });
    await pick(root, 'pricing', ['b']);
    expect((await readJson(root, META)).picked).toEqual(['b']);
  });

  it('takes the shots before it writes the pick', async () => {
    const root = await labProject({ [META]: makeMeta() });
    const seen: string[] = [];
    await pick(root, 'pricing', ['a'], {
      takeShots: async (slug) => {
        seen.push(`${slug}:${String((await readJson(root, META)).status)}`);
      },
    });
    expect(seen).toEqual(['pricing:open']);
  });

  it('keeps the experiment open when the shots fail', async () => {
    const root = await labProject({ [META]: makeMeta() });
    const takeShots = async (): Promise<void> => {
      throw new Error('frame a did not load');
    };
    await expect(pick(root, 'pricing', ['a'], { takeShots })).rejects.toMatchObject({ code: 'lab.pick.shots', cause: { message: 'frame a did not load' } });
    expect((await readJson(root, META)).status).toBe('open');
  });

  it('refuses a pick of a shipped experiment', async () => {
    const root = await labProject({ [META]: makeMeta({ status: 'shipped', picked: ['a'], ref: 'v1.0.0' }) });
    await expect(pick(root, 'pricing', ['a'])).rejects.toThrow(/shipped is final/);
  });
});

describe('ship', () => {
  const picked = makeMeta({ status: 'picked', picked: ['a'], spec: 'docs/specs/pricing.md' });

  it('writes shipped and the ref that resolves', async () => {
    const root = await labProject({ [META]: picked });
    await ship(root, 'pricing', 'abc1234', { git: fakeGit({ refs: ['abc1234'] }) });
    expect(await readJson(root, META)).toMatchObject({ status: 'shipped', ref: 'abc1234' });
  });

  it('accepts a version whose v tag resolves', async () => {
    const root = await labProject({ [META]: picked });
    const git = fakeGit({ refs: ['v1.4.0'] });
    await ship(root, 'pricing', '1.4.0', { git });
    expect(git.asked).toEqual(['1.4.0', 'v1.4.0']);
    expect((await readJson(root, META)).ref).toBe('1.4.0');
  });

  it('refuses a ref that names nothing', async () => {
    const root = await labProject({ [META]: picked });
    await expect(ship(root, 'pricing', 'nope', { git: fakeGit() })).rejects.toMatchObject({ code: 'lab.ship.ref' });
  });

  it('refuses an experiment without spec', async () => {
    const root = await labProject({ [META]: makeMeta({ status: 'picked', picked: ['a'] }) });
    await expect(ship(root, 'pricing', 'abc1234', { git: fakeGit({ refs: ['abc1234'] }) })).rejects.toMatchObject({ code: 'lab.ship.spec' });
  });

  it('refuses to ship an open experiment', async () => {
    const root = await labProject({ [META]: makeMeta({ spec: 'docs/specs/pricing.md' }) });
    await expect(ship(root, 'pricing', 'abc1234', { git: fakeGit({ refs: ['abc1234'] }) })).rejects.toThrow(/Pick a variant first/);
  });
});

describe('drop', () => {
  it('writes dropped and the reason', async () => {
    const root = await labProject({ [META]: makeMeta({ status: 'picked', picked: ['a'] }) });
    await drop(root, 'pricing', 'no signal');
    expect(await readJson(root, META)).toMatchObject({ status: 'dropped', reason: 'no signal', picked: ['a'] });
  });

  it('refuses a blank reason', async () => {
    const root = await labProject({ [META]: makeMeta() });
    await expect(drop(root, 'pricing', '  ')).rejects.toMatchObject({ code: 'lab.drop.reason' });
  });

  it('refuses to drop a dropped experiment', async () => {
    const root = await labProject({ [META]: makeMeta({ status: 'dropped', reason: 'x' }) });
    await expect(drop(root, 'pricing', 'again')).rejects.toMatchObject({ code: 'lab.status.move' });
  });

  it('leaves the folder in place after a pick and a drop', async () => {
    const root = await labProject({ [META]: makeMeta() });
    await pick(root, 'pricing', ['a']);
    await drop(root, 'pricing', 'no signal');
    expect(await readdir(join(root, 'lab'))).toEqual(['pricing']);
    expect(await readdir(join(root, 'lab/pricing'))).toEqual(['meta.json']);
  });
});
