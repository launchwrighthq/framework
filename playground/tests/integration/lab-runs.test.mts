// Runs of the playground experiments: a TS and a Python data run, a model run on the fake llm
// profile, resume and stop, the baseline check and the cost gates. Each run works on a copy of the
// experiment (`--root`); `lw-lab` runs in the playground, whose `llm` section names the fake profile.
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { childEnv, copyLab } from '../support/lab.mts';
import { lw, PLAYGROUND } from '../support/playground.mts';

interface RunFile {
  id: string;
  finishedAt?: string;
  variants: string[];
  result: { variants: Record<string, Record<string, number | null>>; totalUsd: number; baseline?: { runId: string; regressed: Array<{ case: string; variant: string }> } };
}

function run(root: string, args: string[]): { status: number; out: string } {
  const got = lw(['lab', ...args, '--root', root], PLAYGROUND, childEnv() as Record<string, string>);
  return { status: got.status, out: got.stdout + got.stderr };
}

async function runIds(root: string, slug: string): Promise<string[]> {
  return (await readdir(join(root, 'lab', slug, 'runs'))).sort();
}

async function runFile(root: string, slug: string, id: string): Promise<RunFile> {
  return JSON.parse(await readFile(join(root, 'lab', slug, 'runs', id, 'run.json'), 'utf8')) as RunFile;
}

async function records(root: string, slug: string, id: string): Promise<Array<{ unit: string; at: string }>> {
  const text = await readFile(join(root, 'lab', slug, 'runs', id, 'records.jsonl'), 'utf8');
  return text.split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { unit: string; at: string });
}

/** A lab copy with one finished run of the model experiment. For a hook: one `lw lab run` takes many seconds on a busy host. */
async function finishedRun(): Promise<{ root: string; id: string }> {
  const root = await copyLab(await mkdtemp(join(tmpdir(), 'lw-lab-')), ['reply-model']);
  const first = run(root, ['run', 'reply-model']);
  if (first.status !== 0) throw new Error(`lw lab run exited ${first.status}: ${first.out}`);
  const [id] = (await runIds(root, 'reply-model')) as [string];
  return { root, id };
}

describe('lw lab run on a data experiment', () => {
  const stored: string[] = [];
  afterEach(async () => {
    for (const dir of stored.splice(0)) await rm(dir, { recursive: true, force: true });
  });

  it('reads an input.json storage key through the local storage driver of the playground', async () => {
    const root = await copyLab(await tmpDir(), ['notes-ranking']);
    const experiment = join(root, 'lab', 'notes-ranking');
    const key = `lab-tests/${basename(root)}/notes.json`;
    // The local driver of the playground keeps an object at `.lw/storage/<key>`.
    const object = join(PLAYGROUND, '.lw', 'storage', ...key.split('/'));
    stored.push(join(PLAYGROUND, '.lw', 'storage', 'lab-tests', basename(root)));
    await mkdir(join(object, '..'), { recursive: true });
    await copyFile(join(experiment, 'input', 'notes.json'), object);
    await rm(join(experiment, 'input', 'notes.json'));
    const sha256 = createHash('sha256').update(await readFile(object)).digest('hex');
    await writeFile(join(experiment, 'input.json'), JSON.stringify({ 'notes.json': { key, sha256 } }));
    const got = run(root, ['run', 'notes-ranking']);
    expect(got.status, got.out).toBe(0);
    const [id] = await runIds(root, 'notes-ranking');
    // The same notes as input/notes.json, so the same top three by opens: 73 + 58 + 44.
    expect((await runFile(root, 'notes-ranking', id as string)).result.variants['opens']).toMatchObject({ opensInTop3: 175, rowCount: 10 });
  });

  it('runs the TS variants in process and writes the metrics of each in run.json', async () => {
    const root = await copyLab(await tmpDir(), ['notes-ranking']);
    const got = run(root, ['run', 'notes-ranking']);
    expect(got.status, got.out).toBe(0);
    const [id] = await runIds(root, 'notes-ranking');
    const file = await runFile(root, 'notes-ranking', id as string);
    expect(file.finishedAt).toBeDefined();
    expect(Object.keys(file.result.variants)).toEqual(['current', 'opens', 'blend']);
    // The top three by opens in input/notes.json: 73 + 58 + 44.
    expect(file.result.variants['opens']).toMatchObject({ opensInTop3: 175, rowCount: 10 });
  });

  it('runs the Python variants through lw-lab and writes run.json', async () => {
    const root = await copyLab(await tmpDir(), ['notes-tags']);
    const got = run(root, ['run', 'notes-tags']);
    expect(got.status, got.out).toBe(0);
    const [id] = await runIds(root, 'notes-tags');
    const file = await runFile(root, 'notes-tags', id as string);
    // The keyword table tags 7 of the 8 notes; "Gift ideas" has no word of it.
    expect(file.result.variants['keywords']).toMatchObject({ tagged: 7, rowCount: 8 });
    expect(file.result.variants['current']).toMatchObject({ tagged: 8 });
  });
});

describe('lw lab run on the model experiment', () => {
  it('writes the score, latency, tokens and USD of each variant on the fake profile', async () => {
    const root = await copyLab(await tmpDir(), ['reply-model']);
    const got = run(root, ['run', 'reply-model']);
    expect(got.status, got.out).toBe(0);
    expect(got.out).toMatch(/^run \S+ started$/m);
    const [id] = await runIds(root, 'reply-model');
    const file = await runFile(root, 'reply-model', id as string);
    for (const variant of ['current', 'short']) {
      expect(file.result.variants[variant]).toMatchObject({ cases: 4, score: 1, passRate: 1, totalUsd: 0 });
      expect(file.result.variants[variant]?.['latencyP50Ms']).toEqual(expect.any(Number));
      expect(file.result.variants[variant]?.['tokensIn']).toBeGreaterThan(0);
    }
  });

  it('writes the stop marker into the newest unfinished run', async () => {
    const root = await copyLab(await tmpDir(), ['reply-model']);
    expect(run(root, ['run', 'reply-model']).status).toBe(0);
    const [id] = (await runIds(root, 'reply-model')) as [string];
    const dir = join(root, 'lab', 'reply-model', 'runs', id);
    const unfinished: Partial<RunFile> = await runFile(root, 'reply-model', id);
    delete unfinished.finishedAt;
    await writeFile(join(dir, 'run.json'), `${JSON.stringify(unfinished, null, 2)}\n`);
    expect(run(root, ['stop', 'reply-model']).out).toContain(`run ${id} of lab/reply-model stops at its next unit`);
    expect(await readdir(dir)).toContain('stop');
  });
});

describe('lw lab run on an unfinished run', () => {
  let root = '';
  let id = '';
  beforeAll(async () => {
    ({ root, id } = await finishedRun());
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  it('resumes an unfinished run at the first case it lacks', async () => {
    const dir = join(root, 'lab', 'reply-model', 'runs', id);
    // Two finished units and no finishedAt: the state of a run killed after its second case.
    const kept = (await records(root, 'reply-model', id)).slice(0, 2);
    await writeFile(join(dir, 'records.jsonl'), kept.map((r) => `${JSON.stringify(r)}\n`).join(''));
    const unfinished: Partial<RunFile> = await runFile(root, 'reply-model', id);
    delete unfinished.finishedAt;
    await writeFile(join(dir, 'run.json'), `${JSON.stringify(unfinished, null, 2)}\n`);

    const resumed = run(root, ['run', 'reply-model']);
    expect(resumed.status, resumed.out).toBe(0);
    expect(resumed.out).toContain(`run ${id} resumed`);
    expect(resumed.out).not.toContain('current @1 export:');
    expect(resumed.out).toContain('current @1 restore:');
    const after = await records(root, 'reply-model', id);
    expect(after.slice(0, 2)).toEqual(kept);
    expect(after).toHaveLength(8);
    expect(await runIds(root, 'reply-model')).toEqual([id]);
  });
});

describe('lw lab run --baseline', () => {
  let root = '';
  let base = '';
  beforeAll(async () => {
    ({ root, id: base } = await finishedRun());
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  it('exits 1 when a case that passed in the baseline fails now, and names it', async () => {
    const cases = join(root, 'lab', 'reply-model', 'cases.jsonl');
    const text = await readFile(cases, 'utf8');
    await writeFile(cases, text.replace('"expected":"Fake answer to: Can I share one note with a friend?"', '"expected":"Yes. Open the note and tap Share."'));
    const got = run(root, ['run', 'reply-model', '--baseline', base]);
    expect(got.status, got.out).toBe(1);
    expect(got.out).toContain(`regressed: case share variant current passed in ${base} and fails now`);
  });
});

describe('lw lab run cost gates', () => {
  const GPU_VARIANTS = `${JSON.stringify([
    { id: 'current', profile: 'fake' },
    { id: 'gpu', profile: 'fake', shape: 'gpu-small' },
  ])}\n`;

  async function gpuCopy(): Promise<string> {
    const root = await copyLab(await tmpDir(), ['reply-model'], { 'lab/reply-model/variants.json': GPU_VARIANTS });
    const metaPath = join(root, 'lab', 'reply-model', 'meta.json');
    const meta = JSON.parse(await readFile(metaPath, 'utf8')) as Record<string, unknown>;
    await writeFile(metaPath, `${JSON.stringify({ ...meta, variants: [{ id: 'current', name: 'Current' }, { id: 'gpu', name: 'Rented GPU' }] }, null, 2)}\n`);
    return root;
  }

  it('stops a variant that rents without --rent and --max-usd, before any call', async () => {
    const root = await gpuCopy();
    const got = run(root, ['run', 'reply-model']);
    expect(got.status, got.out).toBe(2);
    expect(got.out).toContain('rents shape gpu-small: pass --rent');
    expect(got.out).toContain('this run can spend money: pass --max-usd <n>');
  });

  it('stops a paid variant with no price and names it', async () => {
    const root = await gpuCopy();
    const got = run(root, ['run', 'reply-model', '--rent', '--max-usd', '1']);
    expect(got.status, got.out).toBe(2);
    expect(got.out).toMatch(/gpu has no price/);
  });

  it('prints the units and the estimate on --dry-run and writes no run', async () => {
    const root = await copyLab(await tmpDir(), ['reply-model']);
    const got = run(root, ['run', 'reply-model', '--dry-run']);
    expect(got.status, got.out).toBe(0);
    expect(got.out).toContain('variant current: 4 units');
    expect(await readdir(join(root, 'lab', 'reply-model'))).not.toContain('runs');
  });
});
