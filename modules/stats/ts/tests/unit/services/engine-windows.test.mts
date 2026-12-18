import { describe, expect, it } from 'vitest';
import { afterCut, hourWindows, retentionCut, trailingStart } from '../../../src/services/engine-windows.mts';

const at = (iso: string): Date => new Date(`${iso}Z`);
const win = (from: string, to: string) => ({ from: at(from), to: at(to) });

describe('trailingStart', () => {
  it('starts trailingHours before the current UTC hour without an open transaction', () => {
    expect(trailingStart(at('2026-11-11T10:30:00'), 2, null)).toEqual(at('2026-11-11T08:00:00'));
  });

  // A transaction that started at 07:10 wrote into the 07:00 hour, which its trigger did not mark.
  it('widens to the hour of the oldest open transaction less trailingHours minus one', () => {
    expect(trailingStart(at('2026-11-11T10:30:00'), 2, at('2026-11-11T07:10:00'))).toEqual(at('2026-11-11T06:00:00'));
  });

  it('keeps the plain start when the open transaction is recent', () => {
    expect(trailingStart(at('2026-11-11T10:30:00'), 2, at('2026-11-11T10:29:00'))).toEqual(at('2026-11-11T08:00:00'));
  });
});

describe('retentionCut', () => {
  it('gives the UTC midnight retainedDays before now', () => {
    expect(retentionCut(at('2026-11-11T10:30:00'), 5)).toEqual(at('2026-11-06T00:00:00'));
  });

  it('gives no cut without retention', () => {
    expect(retentionCut(at('2026-11-11T10:30:00'), null)).toBeNull();
  });
});

describe('hourWindows', () => {
  it('merges adjacent marked hours and drops hours outside the span', () => {
    const hours = [at('2026-11-05T03:20:00'), at('2026-11-05T04:00:00'), at('2026-11-05T03:59:00'), at('2026-11-05T07:00:00'), at('2026-11-01T00:00:00')];
    expect(hourWindows(hours, at('2026-11-02T00:00:00'), at('2026-11-06T00:00:00'))).toEqual([win('2026-11-05T03:00:00', '2026-11-05T05:00:00'), win('2026-11-05T07:00:00', '2026-11-05T08:00:00')]);
  });
});

describe('afterCut', () => {
  it('merges overlapping windows and cuts the part before the cut', () => {
    const windows = [win('2026-11-04T00:00:00', '2026-11-07T00:00:00'), win('2026-11-06T12:00:00', '2026-11-08T00:00:00'), win('2026-11-01T00:00:00', '2026-11-02T00:00:00')];
    expect(afterCut(windows, at('2026-11-05T00:00:00'))).toEqual([win('2026-11-05T00:00:00', '2026-11-08T00:00:00')]);
  });
});
