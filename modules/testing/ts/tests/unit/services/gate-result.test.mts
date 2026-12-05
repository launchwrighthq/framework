import { describe, expect, it } from 'vitest';
import { GATE_RESULT_PREFIX, gateResultLine, parseGateResultLine, type StepFailure, testFailure } from '../../../src/services/gate-result.mts';
import type { RunRecord } from '../../../src/services/record.mts';
import { scenarioRecord } from '../../../src/testing/contract.mts';

const NO_FILE: StepFailure = { code: 3, attributable: false, failedFiles: [] };

describe('gateResultLine', () => {
  it('writes one line that parseGateResultLine reads back', () => {
    const steps = { lint: NO_FILE, test: { code: 1, attributable: true, failedFiles: ['tests/unit/a "b"\n.test.mts'] } };
    const line = gateResultLine(steps);
    expect(line.startsWith(GATE_RESULT_PREFIX)).toBe(true);
    expect(line.split('\n')).toHaveLength(1);
    expect(parseGateResultLine(line)).toEqual(steps);
  });
});

describe('parseGateResultLine', () => {
  it('gives null for a line that holds no record', () => {
    expect(parseGateResultLine('verify: red in 1.0s')).toBeNull();
    expect(parseGateResultLine(`${GATE_RESULT_PREFIX}{"test":`)).toBeNull();
    expect(parseGateResultLine(`${GATE_RESULT_PREFIX}{"test":{"code":1,"attributable":true,"failedFiles":[1]}}`)).toBeNull();
  });
});

describe('testFailure', () => {
  it('names the failed files of a red run, sorted', () => {
    const red = scenarioRecord('red');
    const file = red.files[0] as RunRecord['files'][number];
    const record: RunRecord = { ...red, files: [{ ...file, path: 'b.test.mts' }, { ...file, path: 'a.test.mts' }, { ...file, path: 'c.test.mts', status: 'pass', failures: [] }] };
    expect(testFailure(record, 1)).toEqual({ code: 1, attributable: true, failedFiles: ['a.test.mts', 'b.test.mts'] });
  });

  it('names no file for an error, a crash and a run without a record', () => {
    const red = scenarioRecord('red');
    expect(testFailure({ ...red, status: 'crash', exitCode: 3 }, 3)).toEqual(NO_FILE);
    expect(testFailure({ ...red, status: 'error', exitCode: 2 }, 2)).toEqual({ ...NO_FILE, code: 2 });
    expect(testFailure(null, 2)).toEqual({ ...NO_FILE, code: 2 });
  });

  it('names no file for a red record whose failed path leaves the checkout', () => {
    const red = scenarioRecord('red');
    const file = red.files[0] as RunRecord['files'][number];
    expect(testFailure({ ...red, files: [{ ...file, path: '../outside.test.mts' }] }, 1)).toEqual({ ...NO_FILE, code: 1 });
  });
});
