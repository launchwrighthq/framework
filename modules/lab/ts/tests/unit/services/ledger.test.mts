import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appendRecord, hashInputs, openRun, readRecords, requestStop, stopRequested } from '../../../src/services/ledger.mts';
import { labProject } from '../../support/lab-project.mts';

const AT = new Date('2026-11-24T15:30:05.000Z');

async function experiment(): Promise<string> {
  const root = await labProject({
    'lab/rank/meta.json': {},
    'lab/rank/input/events.jsonl': '{"a":1}\n',
    'lab/rank/variants/current.mts': 'export const transform = () => ({ rows: [] });\n',
    'lab/rank/variants/__pycache__/x.pyc': 'cache',
    'lab/rank/input/.hidden': 'x',
  });
  return join(root, 'lab/rank');
}

describe('hashInputs', () => {
  it('hashes input and variant files and skips hidden and cache files', async () => {
    const dir = await experiment();
    expect(Object.keys(await hashInputs(dir))).toEqual(['input/events.jsonl', 'variants/current.mts']);
  });
});

describe('openRun', () => {
  it('names a new run by its start minute and commit', async () => {
    const dir = await experiment();
    const open = await openRun(dir, { commit: 'abc12345', variants: ['current'], flags: {}, at: AT });
    expect(open.run.id).toBe('20261124-1530-abc12345');
    expect(open.resumed).toBe(false);
  });

  it('uses the start second when the minute is taken', async () => {
    const dir = await experiment();
    const first = await openRun(dir, { commit: 'abc12345', variants: ['current'], flags: {}, at: AT });
    await writeFile(join(first.dir, 'run.json'), JSON.stringify({ ...first.run, finishedAt: AT.toISOString() }));
    const second = await openRun(dir, { commit: 'abc12345', variants: ['current'], flags: {}, at: AT });
    expect(second.run.id).toBe('20261124-153005-abc12345');
  });

  it('resumes the newest unfinished run when nothing changed', async () => {
    const dir = await experiment();
    const first = await openRun(dir, { commit: 'abc12345', variants: ['current'], flags: {}, at: AT });
    await requestStop(dir);
    const again = await openRun(dir, { commit: 'abc12345', variants: ['current'], flags: { maxUsd: 1 }, at: AT });
    expect(again).toMatchObject({ dir: first.dir, resumed: true, run: { flags: { maxUsd: 1 } } });
    expect(await stopRequested(first.dir)).toBe(false);
  });

  it('starts a new run when an input file changed', async () => {
    const dir = await experiment();
    const first = await openRun(dir, { commit: 'abc12345', variants: ['current'], flags: {}, at: AT });
    await appendFile(join(dir, 'input/events.jsonl'), '{"a":2}\n');
    const again = await openRun(dir, { commit: 'abc12345', variants: ['current'], flags: {}, at: new Date('2026-11-24T15:31:00.000Z') });
    expect(again.resumed).toBe(false);
    expect(again.dir).not.toBe(first.dir);
  });

  it('cuts a torn ledger line before it resumes', async () => {
    const dir = await experiment();
    const first = await openRun(dir, { commit: 'abc12345', variants: ['current'], flags: {}, at: AT });
    await appendRecord(first.dir, { unit: 'data:current' });
    await appendFile(join(first.dir, 'records.jsonl'), '{"unit":"da');
    expect(await readRecords(first.dir)).toEqual([{ unit: 'data:current' }]);
    await openRun(dir, { commit: 'abc12345', variants: ['current'], flags: {}, at: AT });
    expect(await readFile(join(first.dir, 'records.jsonl'), 'utf8')).toBe('{"unit":"data:current"}\n');
  });
});

describe('requestStop', () => {
  it('refuses an experiment with no unfinished run', async () => {
    await expect(requestStop(await experiment())).rejects.toMatchObject({ code: 'lab.run.none' });
  });
});
