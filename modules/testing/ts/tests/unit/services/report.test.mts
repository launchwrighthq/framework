import { describe, expect, it } from 'vitest';
import type { FileResult, RunRecord } from '../../../src/services/record.mts';
import { decodeRecordLine, encodeRecordLine, formatReport, RECORD_LINE_PREFIX } from '../../../src/services/report.mts';

const GIB = 1024 ** 3;

function file(path: string, durationMs: number, over: Partial<FileResult> = {}): FileResult {
  return { path, runner: path.endsWith('.py') ? 'pytest' : 'vitest', tier: 'unit', status: 'pass', durationMs, tests: 2, failures: [], ...over };
}

function record(over: Partial<RunRecord> = {}): RunRecord {
  const files = [
    ...Array.from({ length: 11 }, (_, i) => file(`modules/m/ts/tests/unit/f${String(i).padStart(2, '0')}.test.mts`, (i + 1) * 100)),
    file('modules/queue/py/tests/integration/test_worker.py', 4200, {
      tier: 'integration',
      status: 'fail',
      tests: 3,
      failures: ['modules/queue/py/tests/integration/test_worker.py::test_releases_a_lease_after_the_deadline: AssertionError: lease kept'],
    }),
  ];
  return {
    id: '2026-11-11T10-00-00-000Z',
    started: '2026-11-11T10:00:00.000Z',
    commit: 'abc1234',
    dirty: false,
    seed: 48213,
    target: 'local',
    machine: 'box',
    plan: {
      reason: '14 changed files since main',
      full: false,
      packages: [
        { name: 'queue', dir: 'modules/queue', languages: ['ts', 'py'], why: 'changed' },
        { name: 'm', dir: 'modules/m', languages: ['ts'], why: 'depends on queue' },
      ],
      tiers: ['unit', 'integration'],
      files: files.map((f) => f.path),
    },
    workers: { workers: 11, cpus: 23, memory: 18 * GIB, cap: 16, env: null, devbox: null },
    files,
    skips: 0,
    xfails: [{ test: 'lease > survives failover', reason: 'QUEUE-7: lease lost on failover' }],
    warnings: ['commit abc1234 changes an expect line in modules/m/ts/tests/unit/f00.test.mts and no source line'],
    status: 'red',
    exitCode: 1,
    durationMs: 26_300,
    runners: [
      { runner: 'vitest', exitCode: 0, durationMs: 9_800, tail: [] },
      { runner: 'pytest', exitCode: 1, durationMs: 14_100, tail: ['E   AssertionError: lease kept'] },
    ],
    ...over,
  };
}

describe('formatReport', () => {
  it('prints the spec report lines in order', () => {
    expect(formatReport(record()).split('\n')).toEqual([
      'lw test: 14 changed files since main; plan 2 packages (+1 dependents); seed 48213',
      'workers 11 (cpus 23, memory 18.0 GiB, cap 16, LW_TEST_WORKERS -, DEVBOX_TOKENS -)',
      'skip 0   xfail 1 (QUEUE-7: lease lost on failover)',
      'vitest   ok    22 tests  11 files  9.8s',
      'pytest   fail  3 tests  1 files  14.1s',
      '  FAIL modules/queue/py/tests/integration/test_worker.py::test_releases_a_lease_after_the_deadline: AssertionError: lease kept',
      '       E   AssertionError: lease kept',
      'slowest files: modules/queue/py/tests/integration/test_worker.py 4.2s, modules/m/ts/tests/unit/f10.test.mts 1.1s, modules/m/ts/tests/unit/f09.test.mts 1.0s, modules/m/ts/tests/unit/f08.test.mts 0.9s, modules/m/ts/tests/unit/f07.test.mts 0.8s, modules/m/ts/tests/unit/f06.test.mts 0.7s, modules/m/ts/tests/unit/f05.test.mts 0.6s, modules/m/ts/tests/unit/f04.test.mts 0.5s, modules/m/ts/tests/unit/f03.test.mts 0.4s, modules/m/ts/tests/unit/f02.test.mts 0.3s',
      'warning: commit abc1234 changes an expect line in modules/m/ts/tests/unit/f00.test.mts and no source line',
      'lw test: red in 26.3s   re-run: lw test --failed',
    ]);
  });

  it('names the file that a crashed worker ran', () => {
    const crashed = record({
      status: 'crash',
      exitCode: 3,
      files: [file('modules/m/ts/tests/unit/heavy.test.mts', 900, { status: 'crash', tests: 0 })],
      warnings: [],
      runners: [{ runner: 'vitest', exitCode: 1, durationMs: 900, tail: [] }],
    });
    const lines = formatReport(crashed).split('\n');
    expect(lines).toContain('vitest   crash 0 tests  1 files  0.9s');
    expect(lines).toContain('  CRASH modules/m/ts/tests/unit/heavy.test.mts: the worker stopped while it ran this file');
    expect(lines.at(-1)).toBe('lw test: crash in 26.3s   re-run: lw test --failed');
  });

  it('counts the unfinished files of a stopped run and names the re-run', () => {
    const stopped = record({
      status: 'stopped',
      exitCode: 143,
      files: [file('a/tests/unit/x.test.mts', 10), file('a/tests/unit/y.test.mts', 0, { status: 'unfinished', tests: 0 }), file('a/tests/unit/z.test.mts', 0, { status: 'unfinished', tests: 0 })],
      warnings: [],
      runners: [{ runner: 'vitest', exitCode: 143, durationMs: 10, tail: [] }],
    });
    const lines = formatReport(stopped).split('\n');
    expect(lines).toContain('vitest   stop  2 tests  3 files  0.0s');
    expect(lines).toContain('  UNFINISHED 2 files: the run stopped before they ended');
    expect(lines.at(-1)).toBe('lw test: stopped in 26.3s   re-run: lw test --failed');
  });

  it('ends a green report without a re-run hint', () => {
    const green = record({ status: 'green', exitCode: 0, files: [file('a/tests/unit/x.test.mts', 10)], warnings: [], runners: [{ runner: 'vitest', exitCode: 0, durationMs: 10, tail: [] }] });
    expect(formatReport(green).split('\n').at(-1)).toBe('lw test: green in 26.3s');
  });
});

describe('record line', () => {
  it('encodes a record that decodes to the same record', () => {
    const line = encodeRecordLine(record());
    expect(line.startsWith(RECORD_LINE_PREFIX)).toBe(true);
    expect(line).not.toContain('\n');
    expect(decodeRecordLine(line)).toEqual(record());
  });

  it('decodes the record of a stopped run', () => {
    const stopped = record({ status: 'stopped', exitCode: 143, files: [file('a/tests/unit/y.test.mts', 0, { status: 'unfinished', tests: 0 })] });
    expect(decodeRecordLine(encodeRecordLine(stopped))).toEqual(stopped);
  });

  it('decodes another line or a broken record to null', () => {
    expect(decodeRecordLine('lw test: green in 1.0s')).toBeNull();
    expect(decodeRecordLine(`${RECORD_LINE_PREFIX}bm90IGpzb24=`)).toBeNull();
    expect(decodeRecordLine(`${RECORD_LINE_PREFIX}${Buffer.from('{"id":1}').toString('base64')}`)).toBeNull();
  });
});
