import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CountdownMachine } from '../../../../src/services/machines/countdown.mts';

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: 0 }));
afterEach(() => void vi.useRealTimers());

function build(until: number | null): { machine: CountdownMachine; ends: () => number } {
  let ends = 0;
  const props = { until, clock: () => Date.now(), onEnd: () => (ends += 1) };
  return { machine: new CountdownMachine(() => props, Date.now()), ends: () => ends };
}

describe('CountdownMachine', () => {
  it('steps on each whole second of the time left', () => {
    const { machine, ends } = build(2500);
    machine.run();
    const seen = [machine.state().seconds];
    for (const ms of [499, 1, 1000, 1000]) {
      vi.advanceTimersByTime(ms);
      seen.push(machine.state().seconds);
    }
    expect(seen).toEqual([3, 3, 2, 1, 0]);
    expect([ends(), vi.getTimerCount()]).toEqual([1, 0]);
  });

  it('reports no end for a time that was over before the page', () => {
    const { machine, ends } = build(-1);
    machine.run();
    expect([machine.state().seconds, ends()]).toEqual([0, 0]);
  });

  it.each([null, Number.NaN])('counts nothing to %s', (until) => {
    const { machine } = build(until);
    machine.run();
    expect([machine.state().seconds, vi.getTimerCount()]).toEqual([0, 0]);
  });

  it('holds one timer after a second run, and none after a stop', () => {
    const { machine } = build(5000);
    machine.run();
    machine.run();
    expect(vi.getTimerCount()).toBe(1);
    machine.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
