// usePreference: the first read of a saved value races the first save of the operator.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConsoleClient, createMemoryHistory, usePreference } from '../../../../src/react/index.mts';
import { type FakeCall, fakeApi, meOf, preferenceRoutes, type Route, WithConsole } from '../../../support/dom.tsx';

afterEach(cleanup);

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

/** A preference API whose first GET answers only when the test calls `answerRead`. */
function slowRead(stored: boolean) {
  const puts: unknown[] = [];
  let answerRead: () => void = () => undefined;
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const key = decodeURIComponent(new URL(String(input), 'http://console.test').pathname.split('/').pop() ?? '');
    if (init?.method === 'PUT') {
      const value = (JSON.parse(String(init.body)) as { value: unknown }).value;
      puts.push(value);
      return Response.json({ key, value });
    }
    await new Promise<void>((resolve) => {
      answerRead = resolve;
    });
    return Response.json({ key, value: stored });
  };
  const client = createConsoleClient({ fetch });
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <WithConsole me={meOf(['console.enter'])} client={client} history={createMemoryHistory('/')}>
      {children}
    </WithConsole>
  );
  return { wrapper, puts, answer: () => answerRead() };
}

describe('usePreference', () => {
  it('keeps a save made before the first read returns', async () => {
    const api = slowRead(false);
    const { result } = renderHook(() => usePreference('console.rail', isBoolean), { wrapper: api.wrapper });
    act(() => result.current.save(true));
    await waitFor(() => expect(api.puts).toEqual([true]));
    await act(async () => api.answer());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.value).toBe(true);
  });

  it('shows the stored value when no save came first', async () => {
    const api = slowRead(true);
    const { result } = renderHook(() => usePreference('console.rail', isBoolean), { wrapper: api.wrapper });
    await act(async () => api.answer());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect([result.current.value, api.puts]).toEqual([true, []]);
  });
});

describe('usePreference with a delay', () => {
  const isNumber = (value: unknown): value is number => typeof value === 'number';
  const pass = (ms: number): Promise<void> =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
      for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve));
    });
  const sent = (calls: readonly FakeCall[]): unknown[] => calls.filter((c) => c.method === 'PUT').map((c) => (c.body as { value: unknown }).value);

  function mount(routes: Route[] = []) {
    const api = fakeApi([...routes, preferenceRoutes]);
    const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
      <WithConsole me={meOf(['console.enter'])} client={api.client} history={createMemoryHistory('/')}>
        {children}
      </WithConsole>
    );
    return { ...renderHook(() => usePreference('grid.width', isNumber, { delayMs: 500, failures: 'state' }), { wrapper }), calls: api.calls };
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends the last value once, 500 ms after the last save', async () => {
    const { result, calls } = mount();
    await pass(0);
    act(() => result.current.save(1));
    await pass(499);
    act(() => result.current.save(2));
    await pass(499);
    expect([result.current.value, sent(calls)]).toEqual([2, []]);
    await pass(1);
    expect(sent(calls)).toEqual([2]);
  });

  it('sends a value that waits on unmount, and nothing when none waits', async () => {
    const waits = mount();
    await pass(0);
    act(() => waits.result.current.save(7));
    waits.unmount();
    await pass(1000);
    expect(sent(waits.calls)).toEqual([7]);
    const idle = mount();
    await pass(0);
    idle.unmount();
    await pass(1000);
    expect(sent(idle.calls)).toEqual([]);
  });

  it('holds the error of a failed save until Retry sends the value again', async () => {
    let refuse = true;
    const { result, calls } = mount([(c) => (c.method === 'PUT' && refuse ? { status: 500, body: { error: { code: 'db.down', message: 'down' } } } : undefined)]);
    await pass(0);
    act(() => result.current.save(3));
    await pass(500);
    expect([result.current.value, result.current.saveError === null]).toEqual([3, false]);
    refuse = false;
    act(() => result.current.retry());
    await pass(0);
    expect([result.current.saveError, sent(calls)]).toEqual([null, [3, 3]]);
  });
});
