import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OptionSource, type OptionSourceProps, type OptionSourceState } from '../../../../src/services/machines/option-source.mts';

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup(props: OptionSourceProps<string>) {
  const state: Partial<OptionSourceState<string>> = {};
  return { state, source: new OptionSource<string>(() => props, (patch) => Object.assign(state, patch)) };
}

it('aborts the older search, and only the newer answer shows', async () => {
  const signals: AbortSignal[] = [];
  const { source, state } = setup({
    search: (query, signal) => {
      signals.push(signal);
      return Promise.resolve([query]);
    },
  });
  source.ask('a');
  vi.advanceTimersByTime(0);
  source.ask('ab', 200);
  await vi.advanceTimersByTimeAsync(200);
  expect([signals.map((signal) => signal.aborted), state.found, state.searching]).toEqual([[true, false], ['ab'], false]);
});

it('marks a failed search, reports it, and the next search clears the mark', async () => {
  const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const { source, state } = setup({ search: (query) => (query === 'x' ? Promise.reject(new Error('offline')) : Promise.resolve([query])) });
  source.ask('x');
  await vi.advanceTimersByTimeAsync(0);
  expect([state.failed, state.searching, report.mock.calls.length]).toEqual([true, false, 1]);
  source.ask('y');
  await vi.advanceTimersByTimeAsync(0);
  expect([state.failed, state.found]).toEqual([false, ['y']]);
});

it('asks for the page after one end once, and an empty page ends the list', async () => {
  const onEndReached = vi.fn((_query: string, count: number) => Promise.resolve(count === 1 ? ['b'] : []));
  const { source, state } = setup({ onEndReached });
  source.next('', ['a']);
  source.next('', ['a']);
  await vi.advanceTimersByTimeAsync(0);
  source.next('', ['a', 'b']);
  await vi.advanceTimersByTimeAsync(0);
  source.next('', ['a', 'b']);
  expect([onEndReached.mock.calls.length, state.found, state.more]).toEqual([2, ['a', 'b'], false]);
});
