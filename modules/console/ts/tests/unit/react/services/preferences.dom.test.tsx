// usePreference: the first read of a saved value races the first save of the operator.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { createConsoleClient, createMemoryHistory, usePreference } from '../../../../src/react/index.mts';
import { meOf, WithConsole } from '../../../support/dom.tsx';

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
