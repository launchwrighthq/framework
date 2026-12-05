// The React adapter: a candidate registers with its component, the holder re-renders, and the
// shell wiring arrives on each path and serves a waiting ask when the busy source ends.
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ARBITER_DEFAULTS } from '../../../../src/core/index.mts';
import { ArbiterProvider, useCandidate, useSlotHolder, useWireArbiter } from '../../../../src/react/index.mts';
import { type ArbiterHarness, arbiterHarness, testCandidate } from '../../../../src/testing/index.mts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let clock: FakeClock;
let h: ArbiterHarness;
beforeEach(() => {
  clock = fakeClock();
  h = arbiterHarness(clock);
});
afterEach(() => cleanup());

function Holder(): ReactNode {
  return <p data-testid="holder">{useSlotHolder() ?? 'empty'}</p>;
}

function Welcome({ rank }: { rank: number }): ReactNode {
  useCandidate(testCandidate('welcome', rank));
  return null;
}

function Shell({ path, busy }: { path: string; busy: boolean }): ReactNode {
  useWireArbiter(path, { busy: [() => busy] });
  return <Holder />;
}

describe('React adapter', () => {
  it('registers a candidate while its component is mounted', async () => {
    const view = render(
      <ArbiterProvider arbiter={h.arbiter}>
        <Welcome rank={10} />
        <Holder />
      </ArbiterProvider>,
    );
    await act(async () => {
      await h.arbiter.fireMoment('arrival', '/');
    });
    expect(screen.getByTestId('holder').textContent).toBe('welcome');
    view.rerender(
      <ArbiterProvider arbiter={h.arbiter}>
        <Holder />
      </ArbiterProvider>,
    );
    expect(screen.getByTestId('holder').textContent).toBe('empty');
  });

  it('fires the arrival of the shell path after the settle time', async () => {
    render(
      <ArbiterProvider arbiter={h.arbiter}>
        <Welcome rank={10} />
        <Shell path="/" busy={false} />
      </ArbiterProvider>,
    );
    await act(() => clock.advance(ARBITER_DEFAULTS.settleMs));
    expect(screen.getByTestId('holder').textContent).toBe('welcome');
  });

  it('serves a waiting ask when the busy source ends', async () => {
    h.arbiter.register(testCandidate('linked', 10, { instant: true, moments: [] }));
    const tree = (busy: boolean) => (
      <ArbiterProvider arbiter={h.arbiter}>
        <Shell path="/" busy={busy} />
      </ArbiterProvider>
    );
    const view = render(tree(true));
    act(() => h.arbiter.requestInstant('linked'));
    expect(screen.getByTestId('holder').textContent).toBe('empty');
    view.rerender(tree(false));
    expect(screen.getByTestId('holder').textContent).toBe('linked');
  });
});
