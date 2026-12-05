// githubVars on a stub gh binary in a real child process.
import { describe, expect, it } from 'vitest';
import { githubVars } from '../../../src/index.mts';
import { stubPath, tempRepo } from '../../support/repo.mts';

describe('githubVars', () => {
  it('reads the repository variables from gh variable list', async () => {
    const bin = stubPath(['gh'], { GH_STUB_VARS: JSON.stringify([{ name: 'REGION', value: 'fra1', updatedAt: '2026-11-01T00:00:00Z' }]) });
    expect(await githubVars(tempRepo().root, bin.env).list()).toEqual({ REGION: 'fra1' });
  });

  it('rejects with ci.run.vars when gh cannot answer', async () => {
    const bin = stubPath(['gh'], { GH_STUB_FAIL: '1' });
    await expect(githubVars(tempRepo().root, bin.env).list()).rejects.toMatchObject({ code: 'ci.run.vars' });
  });
});
