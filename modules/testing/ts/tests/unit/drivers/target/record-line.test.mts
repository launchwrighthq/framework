import { describe, expect, it } from 'vitest';
import { resultOf } from '../../../../src/drivers/target/record-line.mts';
import { encodeRecordLine } from '../../../../src/services/report.mts';
import { scenarioRecord } from '../../../../src/testing/contract.mts';

const green = encodeRecordLine(scenarioRecord('green'));
const red = encodeRecordLine(scenarioRecord('red'));

describe('resultOf', () => {
  it('takes the result from the record of a green run', () => {
    expect(resultOf(0, ['lw test: green', green])).toMatchObject({ kind: 'ran', code: 0, record: { status: 'green', warnings: [] } });
  });

  it('takes the result from the record of a red run', () => {
    expect(resultOf(1, [red])).toMatchObject({ kind: 'ran', code: 1, record: { status: 'red' } });
  });

  it('reports no-record and the last line when no record line came', () => {
    expect(resultOf(1, ['bash: lw: command not found'])).toEqual({
      kind: 'infra',
      code: 'no-record',
      message: 'the run exited 1 and printed no ::lw-test-record:: line: bash: lw: command not found',
    });
  });

  it('reports exit-mismatch when the code differs from the record', () => {
    expect(resultOf(1, [green])).toEqual({ kind: 'infra', code: 'exit-mismatch', message: 'the run exited 1, and its record says 0' });
  });

  it('gives bad-record for a record whose id leaves the records folder', () => {
    const forged = encodeRecordLine({ ...scenarioRecord('green'), id: '../../escape' });
    expect(resultOf(0, [forged])).toMatchObject({ kind: 'infra', code: 'bad-record' });
  });

  it('reads a record line that carries a log prefix', () => {
    expect(resultOf(0, [`test (1)\tlw test\t2026-01-01T00:00:00Z ${green}`])).toMatchObject({ kind: 'ran', code: 0 });
  });
});
