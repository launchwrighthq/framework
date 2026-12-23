// The refusals of the host half of `pnpm lw-qa`, and a pass with a leg that has no device here.
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readStamp } from '@launchwrighthq/qa-adapter/world';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildClient, type ClientBuild } from '../../../../tests/support/client-build.mts';
import { BROWSERS_PATH, PLAYGROUND } from '../../../../tests/support/playground.mts';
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
  vi.unstubAllEnvs();
  await rm(work, { recursive: true, force: true });
});

async function runPlan(filter: Pick<RowsOptions, 'only' | 'legs' | 'build'> = {}): Promise<{ code: number; out: string[] }> {
  const out: string[] = [];
  const code = await runRows({ plan, ...filter, out: (line) => void out.push(line) });
  return { code, out };
}

describe('runRows', () => {
  it('exits 2 with one line that names an unknown row', async () => {
    expect(await runPlan({ only: 'nope.row,profile.member' })).toEqual({
      code: 2,
      out: [expect.stringMatching(/^lw-qa: the plan has no row "nope\.row"\. Its rows are profile\.member, /)],
    });
  });

  it('exits 2 with one line that names an unknown leg', async () => {
    expect(await runPlan({ legs: 'fridge' })).toEqual({
      code: 2,
      out: [expect.stringMatching(/^lw-qa: the plan has no leg "fridge"\. Its legs are desktop, /)],
    });
  });

  it('exits 2 when no chosen row runs on a chosen leg', async () => {
    expect(await runPlan({ only: 'profile.member', legs: 'miniapp' })).toEqual({
      code: 2,
      out: ['lw-qa: no row of "profile.member" runs on "miniapp"'],
    });
  });

  it('exits 2 with every problem of an invalid plan on one line', async () => {
    const manifest = JSON.parse(await readFile(plan, 'utf8')) as { title?: string; shots: Array<{ legs: string[] }> };
    delete manifest.title;
    for (const shot of manifest.shots) shot.legs = ['fridge'];
    await writeFile(plan, JSON.stringify(manifest));
    const { code, out } = await runPlan();
    expect(code).toBe(2);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/^lw-qa: .+ is invalid: 5 problem\(s\); /);
    expect(out[0]).toContain('title');
    expect(out[0]).toContain('fridge');
  });

  it('exits 2 with one line for a plan that is not JSON', async () => {
    await writeFile(plan, '{ "title": ');
    expect(await runPlan()).toEqual({ code: 2, out: [expect.stringMatching(/^lw-qa: .+ as JSON/)] });
  });
});

describe('runRows on a client build', () => {
  let build: ClientBuild;

  beforeAll(async () => {
    build = await buildClient();
  });

  afterAll(async () => {
    await build.remove();
  });

  it('exits 1 when one leg passed and another leg had no device', async () => {
    vi.stubEnv('PLAYWRIGHT_BROWSERS_PATH', BROWSERS_PATH);
    const manifest = JSON.parse(await readFile(plan, 'utf8')) as { shots: Array<{ id: string; legs: string[] }> };
    for (const shot of manifest.shots) if (shot.id === 'profile.member') shot.legs = ['desktop', 'telegram-android'];
    await writeFile(plan, JSON.stringify(manifest));
    const { code, out } = await runPlan({ only: 'profile.member', build });
    expect({ code, last: out.at(-1) }).toEqual({ code: 1, last: 'lw-qa: the report status is partial, so not every row passed' });
    // The world of the run stays out of the playground root, where qa-pass.test.mts seeds its own.
    expect(await readStamp(build.root)).toMatchObject({ database: 'playground_qa_rows' });
  });
});
