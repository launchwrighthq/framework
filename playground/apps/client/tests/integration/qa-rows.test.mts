// The refusals of the host half of `pnpm lw-qa`. The passing run is the command itself.
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PLAYGROUND } from '../../../../tests/support/playground.mts';
import { type RowsOptions, runRows } from '../../../../tests/support/qa-rows.mts';

const SLUG = '2026-11-12-playground';

let work: string;
let plan: string;

beforeEach(async () => {
  await mkdir(join(PLAYGROUND, '.lw'), { recursive: true });
  work = await mkdtemp(join(PLAYGROUND, '.lw', 'qa-rows-'));
  plan = join(work, `${SLUG}.shots.json`);
  await cp(join(PLAYGROUND, 'qa', `${SLUG}.shots.json`), plan);
});

afterEach(async () => {
  await rm(work, { recursive: true, force: true });
});

async function refusal(filter: Pick<RowsOptions, 'only' | 'legs'> = {}): Promise<{ code: number; out: string[] }> {
  const out: string[] = [];
  const code = await runRows({ plan, ...filter, out: (line) => void out.push(line) });
  return { code, out };
}

describe('runRows', () => {
  it('exits 2 with one line that names an unknown row', async () => {
    expect(await refusal({ only: 'nope.row,profile.member' })).toEqual({
      code: 2,
      out: [expect.stringMatching(/^lw-qa: the plan has no row "nope\.row"\. Its rows are profile\.member, /)],
    });
  });

  it('exits 2 with one line that names an unknown leg', async () => {
    expect(await refusal({ legs: 'fridge' })).toEqual({
      code: 2,
      out: [expect.stringMatching(/^lw-qa: the plan has no leg "fridge"\. Its legs are desktop, /)],
    });
  });

  it('exits 2 when no chosen row runs on a chosen leg', async () => {
    expect(await refusal({ only: 'profile.member', legs: 'miniapp' })).toEqual({
      code: 2,
      out: ['lw-qa: no row of "profile.member" runs on "miniapp"'],
    });
  });

  it('exits 2 with every problem of an invalid plan on one line', async () => {
    const manifest = JSON.parse(await readFile(plan, 'utf8')) as { title?: string; shots: Array<{ legs: string[] }> };
    delete manifest.title;
    for (const shot of manifest.shots) shot.legs = ['fridge'];
    await writeFile(plan, JSON.stringify(manifest));
    const { code, out } = await refusal();
    expect(code).toBe(2);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/^lw-qa: .+ is invalid: 5 problem\(s\); /);
    expect(out[0]).toContain('title');
    expect(out[0]).toContain('fridge');
  });

  it('exits 2 with one line for a plan that is not JSON', async () => {
    await writeFile(plan, '{ "title": ');
    expect(await refusal()).toEqual({ code: 2, out: [expect.stringMatching(/^lw-qa: .+ as JSON/)] });
  });
});
