import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixturePlan, fixtureRollout } from '../../support/unchanged-project.mts';

/**
 * The transcript of the release before the node-set options: the same functions of
 * tests/support/unchanged-project.mts ran on the source of main and wrote it.
 */
const GOLDEN = join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'project', 'unchanged.json');

async function golden(): Promise<{ rollout: Awaited<ReturnType<typeof fixtureRollout>>; plan: Awaited<ReturnType<typeof fixturePlan>> }> {
  return JSON.parse(await readFile(GOLDEN, 'utf8')) as never;
}

describe('a project with none of the node-set keys', () => {
  it('writes byte-equal files and sends the same commands to its nodes as before', async () => {
    expect(await fixtureRollout()).toEqual((await golden()).rollout);
  });

  it('plans the same steps with the same lines and records as before', async () => {
    expect(await fixturePlan()).toEqual((await golden()).plan);
  });
});
