import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathKind, sha256 } from '@launchwrighthq/kernel/fs';
import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { appendRecord, openRun, readRecords } from '../../../src/services/ledger.mts';
import type { LineSpawner } from '../../../src/services/python-run.mts';
import { listRuns, readRun, runExperiment, stopExperiment } from '../../../src/services/runs.mts';
import { labProject, makeMeta, readJson } from '../../support/lab-project.mts';

const COMMIT = 'abc12345';
const RUN_ID = '20261124-1530-abc12345';

// The variants keep the events whose score passes their threshold.
const variant = (min: number): string =>
  `export function transform(input) {\n  const rows = input['events.jsonl'].filter((e) => e.score >= ${min});\n  return { rows, metrics: { kept: rows.length } };\n}\n`;

async function dataProject(): Promise<string> {
  return labProject({
    'lab/rank/meta.json': makeMeta(),
    'lab/rank/input/events.jsonl': '{"id":1,"score":1}\n{"id":2,"score":2}\n{"id":3,"score":3}\n',
    'lab/rank/variants/current.mts': variant(1),
    'lab/rank/variants/a.mts': variant(3),
  });
}

function quiet(): { out: (line: string) => void; lines: string[] } {
  const lines: string[] = [];
  return { out: (line) => lines.push(line), lines };
}

describe('runExperiment', () => {
  it('runs a TS data experiment in process and writes run.json', async () => {
    const root = await dataProject();
    const got = await runExperiment(root, 'rank', {}, { clock: fakeClock('2026-11-24T15:30:00Z'), commit: COMMIT, ...quiet() });
    expect(got).toEqual({ runId: RUN_ID, code: 0, state: 'finished' });
    const run = await readJson(root, `lab/rank/runs/${RUN_ID}/run.json`);
    expect(run.result).toEqual({ variants: { current: { kept: 3, rowCount: 3 }, a: { kept: 1, rowCount: 1 } }, totalUsd: 0 });
    expect(run.finishedAt).toBe('2026-11-24T15:30:00.000Z');
  });

  it('resumes a killed run and runs only the variants that the ledger lacks', async () => {
    const root = await dataProject();
    const dir = join(root, 'lab/rank');
    const open = await openRun(dir, { commit: COMMIT, variants: ['current', 'a'], flags: {}, at: new Date('2026-11-24T15:29:00Z') });
    await appendRecord(open.dir, { unit: 'data:current', variant: 'current', metrics: { kept: 9 }, rowCount: 9, rows: [] });
    const got = await runExperiment(root, 'rank', {}, { clock: fakeClock('2026-11-24T15:30:00Z'), commit: COMMIT, ...quiet() });
    expect(got.runId).toBe(open.run.id);
    expect((await readRecords(open.dir)).map((r) => r.unit)).toEqual(['data:current', 'data:a']);
  });

  it('prints the units of a dry run and writes no run', async () => {
    const root = await dataProject();
    const { out, lines } = quiet();
    expect(await runExperiment(root, 'rank', { dryRun: true }, { commit: COMMIT, out })).toEqual({ runId: null, code: 0, state: 'dry-run' });
    expect(lines).toEqual(['variant current: 1 unit, USD 0.0000 (a data run calls no provider)', 'variant a: 1 unit, USD 0.0000 (a data run calls no provider)']);
    expect(await listRuns(root, 'rank')).toEqual([]);
  });

  it('sends a model experiment to lw-lab with its flags', async () => {
    const root = await labProject({ 'lab/reply/meta.json': makeMeta({ type: 'model', scorer: 'exact' }) });
    const calls: string[][] = [];
    const spawn: LineSpawner = async (_cmd, args) => {
      calls.push(args);
      return 3;
    };
    const got = await runExperiment(root, 'reply', { allowNetwork: true, maxUsd: 0.1 }, { commit: COMMIT, spawn, ...quiet() });
    expect(got).toEqual({ runId: null, code: 3, state: 'stopped' });
    expect(calls).toEqual([['run', 'lw-lab', 'run', 'reply', '--commit', COMMIT, '--settings', '-', '--allow-network', '--max-usd', '0.1']]);
  });

  it('gives lw-lab the bytes of each input.json key of a Python data run and removes them after', async () => {
    const stored = '[{"id":1}]';
    const root = await labProject({
      'lab/rank/meta.json': makeMeta(),
      'lab/rank/input.json': { 'events.json': { key: 'lab/events.json', sha256: sha256(stored) } },
      'lab/rank/variants/current.py': '',
      'lab/rank/variants/a.py': '',
    });
    const seen: Array<{ files: Record<string, string>; text: string }> = [];
    const spawn: LineSpawner = async (_cmd, _args, o) => {
      const files = (JSON.parse(o.stdin) as { inputFiles: Record<string, string> }).inputFiles;
      seen.push({ files, text: await readFile(files['lab/events.json'] as string, 'utf8') });
      return 0;
    };
    const readStorage = async (key: string): Promise<Uint8Array> => Buffer.from(key === 'lab/events.json' ? stored : '');
    await runExperiment(root, 'rank', {}, { commit: COMMIT, spawn, readStorage, settings: { lab: {} }, ...quiet() });
    expect(seen.map((s) => [Object.keys(s.files), s.text])).toEqual([[['lab/events.json'], stored]]);
    expect(await pathKind(seen[0]?.files['lab/events.json'] as string)).toBe('missing');
  });

  it('refuses a network run without a cap before it spawns', async () => {
    const root = await labProject({ 'lab/reply/meta.json': makeMeta({ type: 'model', scorer: 'exact' }) });
    await expect(runExperiment(root, 'reply', { allowNetwork: true }, { commit: COMMIT })).rejects.toMatchObject({ code: 'lab.run.flags' });
  });

  it('refuses a type that has no runs', async () => {
    const root = await labProject({ 'lab/screen/meta.json': makeMeta({ type: 'ui' }) });
    await expect(runExperiment(root, 'screen', {}, { commit: COMMIT })).rejects.toMatchObject({ code: 'lab.run.type' });
  });
});

describe('stopExperiment', () => {
  it('writes the stop marker of the newest unfinished run', async () => {
    const root = await dataProject();
    const open = await openRun(join(root, 'lab/rank'), { commit: COMMIT, variants: ['current', 'a'], flags: {}, at: new Date('2026-11-24T15:30:00Z') });
    expect(await stopExperiment(root, 'rank')).toBe(open.run.id);
    expect(await readFile(join(open.dir, 'stop'), 'utf8')).toBe('');
  });
});

describe('listRuns', () => {
  it('lists each run with its state and spend', async () => {
    const root = await dataProject();
    await runExperiment(root, 'rank', {}, { clock: fakeClock('2026-11-24T15:30:00Z'), commit: COMMIT, ...quiet() });
    expect(await listRuns(root, 'rank')).toEqual([{ id: RUN_ID, finished: true, startedAt: '2026-11-24T15:30:00.000Z', totalUsd: 0 }]);
  });
});

describe('readRun', () => {
  it('gives the rows of each variant of a data run', async () => {
    const root = await dataProject();
    await runExperiment(root, 'rank', {}, { clock: fakeClock('2026-11-24T15:30:00Z'), commit: COMMIT, ...quiet() });
    const view = await readRun(root, 'rank', RUN_ID);
    expect(view.rows).toEqual({ current: [{ id: 1, score: 1 }, { id: 2, score: 2 }, { id: 3, score: 3 }], a: [{ id: 3, score: 3 }] });
  });

  it('refuses a run id with a path in it', async () => {
    const root = await dataProject();
    await expect(readRun(root, 'rank', '../meta.json')).rejects.toMatchObject({ code: 'lab.run.id' });
  });
});
