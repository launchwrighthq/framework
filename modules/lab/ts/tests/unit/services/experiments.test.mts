import { describe, expect, it } from 'vitest';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { listExperiments, readExperiment } from '../../../src/services/experiments.mts';
import { fakeGit, labProject, makeMeta } from '../../support/lab-project.mts';

const RUN = {
  id: '20261124-1530-abc12345',
  commit: 'abc12345',
  startedAt: '2026-11-24T15:30:00Z',
  variants: ['current', 'a'],
  inputs: {},
  flags: {},
  result: { variants: { current: { score: 1 } }, totalUsd: 0.25 },
};

const ANSWER = { item: 'main', kind: 'choice', value: 'a', person: 'ann', at: '2026-11-24T15:30:00Z', files: {} };

describe('listExperiments', () => {
  it('orders open first, then by the newest git change', async () => {
    const root = await labProject({
      'lab/old-open/meta.json': makeMeta(),
      'lab/new-open/meta.json': makeMeta(),
      'lab/uncommitted/meta.json': makeMeta(),
      'lab/done/meta.json': makeMeta({ status: 'dropped', reason: 'no signal' }),
      'lab/chosen/meta.json': makeMeta({ status: 'picked', picked: ['a'] }),
    });
    const git = fakeGit({
      changes: {
        'lab/old-open': '2026-11-01T00:00:00.000Z',
        'lab/new-open': '2026-11-20T00:00:00.000Z',
        'lab/done': '2026-11-21T00:00:00.000Z',
        'lab/chosen': '2026-11-02T00:00:00.000Z',
      },
    });
    const rows = await listExperiments(root, { git });
    expect(rows.map((r) => r.slug)).toEqual(['uncommitted', 'new-open', 'old-open', 'chosen', 'done']);
    expect(rows[0]?.lastChange).toBeNull();
  });

  it('leaves out the lab/kit/ folder of the project stories', async () => {
    const root = await labProject({ 'lab/pricing/meta.json': makeMeta(), 'lab/kit/solid/save-bar.story.tsx': 'export default {};' });
    expect((await listExperiments(root, { git: fakeGit() })).map((r) => r.slug)).toEqual(['pricing']);
  });

  it('gives a bad meta.json a row whose fault names the field', async () => {
    const root = await labProject({ 'lab/broken/meta.json': { title: 'Broken', type: 'ui', status: 'open', question: 'Q?', date: '2026-11-24' } });
    const [row] = await listExperiments(root, { git: fakeGit() });
    expect(row).toMatchObject({ slug: 'broken', title: 'Broken', type: 'ui', status: 'open' });
    expect(row?.fault).toContain('date');
  });

  it('gives a folder without meta.json a row with null type and status', async () => {
    const root = await labProject({ 'lab/empty/notes.md': 'x' });
    const [row] = await listExperiments(root, { git: fakeGit() });
    expect(row).toMatchObject({ slug: 'empty', title: 'empty', type: null, status: null, fault: 'meta.json is missing' });
  });

  it('counts answer files and sums the USD of every run', async () => {
    const root = await labProject({
      'lab/pricing/meta.json': makeMeta(),
      'lab/pricing/answers/ann/main.json': ANSWER,
      'lab/pricing/answers/bob/main.json': { ...ANSWER, person: 'bob' },
      'lab/pricing/runs/20261124-1530-abc12345/run.json': RUN,
      'lab/pricing/runs/20261124-1600-abc12345/run.json': { ...RUN, id: '20261124-1600-abc12345', result: { ...RUN.result, totalUsd: 0.5 } },
      'lab/quiet/meta.json': makeMeta(),
    });
    const rows = await listExperiments(root, { git: fakeGit() });
    expect(rows.map((r) => [r.slug, r.answers, r.spentUsd])).toEqual([
      ['pricing', 2, 0.75],
      ['quiet', 0, null],
    ]);
  });

  it('reads the variants of a ui experiment from its variants folder', async () => {
    const root = await labProject({
      'lab/screen/meta.json': { title: 'Screen', type: 'ui', status: 'open', question: 'Which?' },
      'lab/screen/variants/b.tsx': '',
      'lab/screen/variants/current.tsx': '',
      'lab/screen/variants/a.tsx': '',
    });
    const [row] = await listExperiments(root, { git: fakeGit() });
    expect(row?.variants.map((v) => v.id)).toEqual(['current', 'a', 'b']);
  });

  it('gives an empty list when the project has no lab folder', async () => {
    expect(await listExperiments(await labProject(), { git: fakeGit() })).toEqual([]);
  });
});

describe('readExperiment', () => {
  it('refuses a slug that names no folder', async () => {
    const root = await labProject({ 'lab/pricing/meta.json': makeMeta() });
    await expect(readExperiment(root, 'other', { git: fakeGit() })).rejects.toMatchObject({ code: 'lab.experiment.missing' });
  });

  it('refuses a slug with a path segment', async () => {
    const err = await readExperiment(await labProject(), '../etc', { git: fakeGit() }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect((err as LaunchwrightError).code).toBe('lab.slug.invalid');
  });

  it('returns the pick fields of a picked experiment', async () => {
    const root = await labProject({ 'lab/pricing/meta.json': makeMeta({ status: 'picked', picked: ['a'], note: 'layout of a', spec: 'docs/specs/x.md' }) });
    const row = await readExperiment(root, 'pricing', { git: fakeGit({ changes: { 'lab/pricing': '2026-11-24T10:00:00.000Z' } }) });
    expect(row).toMatchObject({ status: 'picked', picked: ['a'], note: 'layout of a', spec: 'docs/specs/x.md', lastChange: '2026-11-24T10:00:00.000Z' });
    expect(row.fault).toBeUndefined();
  });
});
