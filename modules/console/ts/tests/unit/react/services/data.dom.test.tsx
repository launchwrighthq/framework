// usePoll in jsdom: no new read while one is out, no older answer over a newer one, and the
// poll cache with one shared request per key.
import { fakeTimers } from '@launchwrighthq/testing';
import { act, cleanup, render, screen } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearPollCache, type Poll, usePoll } from '../../../../src/react/index.mts';

afterEach(() => {
  cleanup();
  clearPollCache();
});

interface Pending<T> {
  resolve(value: T): void;
}

/** A load whose answers the test gives one by one. */
function controlledLoad<T>() {
  const pending: Array<Pending<T>> = [];
  const load = vi.fn(
    () =>
      new Promise<T>((resolve) => {
        pending.push({ resolve });
      }),
  );
  return { load, pending };
}

/** Lets the resolved promises and the React updates run. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

function Show({ load, intervalMs, cacheKey, onPoll }: { load: () => Promise<string>; intervalMs: number | null; cacheKey?: string; onPoll?: (poll: Poll<string>) => void }): ReactNode {
  const poll = usePoll(load, intervalMs, cacheKey === undefined ? {} : { cacheKey });
  onPoll?.(poll);
  return <p data-testid={`poll-${cacheKey ?? 'own'}`}>{poll.loading && poll.data === undefined ? 'loading' : (poll.data ?? 'none')}</p>;
}

describe('usePoll', () => {
  it('skips a beat of the interval while the read before it is out', async () => {
    fakeTimers();
    const { load, pending } = controlledLoad<string>();
    render(<Show load={load} intervalMs={1000} />);
    await act(async () => {
      vi.advanceTimersByTime(3500);
    });
    expect(load).toHaveBeenCalledTimes(1);
    pending[0]?.resolve('first');
    await settle();
    expect(screen.getByTestId('poll-own').textContent).toBe('first');
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('drops an answer of a read that started before an amend', async () => {
    const { load, pending } = controlledLoad<string>();
    let poll: Poll<string> | undefined;
    render(<Show load={load} intervalMs={null} onPoll={(p) => (poll = p)} />);
    await act(async () => {
      poll?.amend(() => 'written');
    });
    pending[0]?.resolve('stale');
    await settle();
    expect(screen.getByTestId('poll-own').textContent).toBe('written');
  });

  it('shares one request between two polls of one cache key', async () => {
    const { load, pending } = controlledLoad<string>();
    render(
      <>
        <Show load={load} intervalMs={null} cacheKey="stats:7d" />
        <div>
          <Show load={load} intervalMs={null} cacheKey="stats:7d" />
        </div>
      </>,
    );
    expect(load).toHaveBeenCalledTimes(1);
    pending[0]?.resolve('42');
    await settle();
    expect(screen.getAllByTestId('poll-stats:7d').map((p) => p.textContent)).toEqual(['42', '42']);
  });

  it('shows the cached answer of a key at once on a new mount', async () => {
    const { load, pending } = controlledLoad<string>();
    const first = render(<Show load={load} intervalMs={null} cacheKey="users" />);
    pending[0]?.resolve('12 users');
    await settle();
    first.unmount();
    render(<Show load={load} intervalMs={null} cacheKey="users" />);
    expect(screen.getByTestId('poll-users').textContent).toBe('12 users');
    expect(load).toHaveBeenCalledTimes(2);
  });
});
