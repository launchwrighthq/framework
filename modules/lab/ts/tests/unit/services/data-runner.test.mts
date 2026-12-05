import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dataLanguage, dataResult } from '../../../src/services/data-runner.mts';
import { labProject } from '../../support/lab-project.mts';

describe('dataLanguage', () => {
  it('refuses an experiment that mixes mts and py variants', async () => {
    const root = await labProject({ 'lab/rank/variants/current.mts': '', 'lab/rank/variants/a.py': '' });
    await expect(dataLanguage(join(root, 'lab/rank'), ['current', 'a'])).rejects.toMatchObject({ code: 'lab.data.mixed' });
  });

  it('names a variant that has no file', async () => {
    const root = await labProject({ 'lab/rank/variants/current.py': '' });
    await expect(dataLanguage(join(root, 'lab/rank'), ['current', 'a'])).rejects.toThrow('variant a has no file variants/a.py');
  });

  it('gives py for python variants', async () => {
    const root = await labProject({ 'lab/rank/variants/current.py': '' });
    expect(await dataLanguage(join(root, 'lab/rank'), ['current'])).toBe('py');
  });
});

describe('dataResult', () => {
  it('gives the metrics and row count of each run variant', () => {
    const records = [{ unit: 'data:a', variant: 'a', metrics: { kept: 2 }, rowCount: 2 }];
    expect(dataResult(records, ['a', 'b'])).toEqual({ variants: { a: { kept: 2, rowCount: 2 } }, totalUsd: 0 });
  });
});
