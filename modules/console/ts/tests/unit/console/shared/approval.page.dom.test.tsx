// The review page `/approvals/:id`: the detail and the input of the kind's component, and the review
// of an approved request that its kind keeps open.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import * as approvalPage from '../../../../src/console/shared/approval.page.tsx';
import { ConsoleApp, createMemoryHistory, defineReview, type ReviewProps } from '../../../../src/react/index.mts';
import { fakeApi, meOf, preferenceRoutes } from '../../../support/dom.tsx';

afterEach(() => cleanup());

const REQUEST = { id: 'a-1', kind: 'payouts.send', payload: { amount: 500 }, state: 'pending', requestedBy: 'u-9', reviewedBy: null, reason: null, lastError: null, createdAt: '2026-12-01T09:00:00.000Z', decidedAt: null };

/** The component of a kind whose approval needs a transaction hash. */
function Payout({ request, setInput }: ReviewProps): ReactNode {
  return (
    <>
      <p>balance {(request.detail as { balance: number } | null)?.balance}</p>
      <input aria-label="Hash" onChange={(e) => setInput?.({ txHash: e.target.value })} />
    </>
  );
}

function mount(request: Record<string, unknown>, refusal?: string) {
  const api = fakeApi([
    (c) => (c.method === 'GET' && c.path === '/me' ? { body: meOf(['console.enter', 'approvals.read', 'approvals.review'], { modules: ['console', 'approvals'] }) } : undefined),
    (c) => (c.method === 'GET' && c.path === '/approvals/a-1' ? { body: request } : undefined),
    (c) => {
      if (c.method !== 'POST' || c.path !== '/approvals/a-1/review') return undefined;
      if (refusal !== undefined) return { status: 400, body: { error: { code: refusal, message: 'refused' } } };
      return { body: { ...REQUEST, state: 'approved', reviewedBy: 'u-1', decidedAt: '2026-12-02T09:00:00.000Z' } };
    },
    preferenceRoutes,
  ]);
  render(<ConsoleApp client={api.client} history={createMemoryHistory('/approvals/a-1')} pages={[{ page: approvalPage }]} reviews={[defineReview('payouts.send', Payout)]} />);
  return api;
}

async function decide(name: 'Approve' | 'Reject'): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name }));
  const dialog = await screen.findByRole('alertdialog');
  const buttons = within(dialog).getAllByRole('button');
  fireEvent.click(buttons.at(-1) as HTMLElement);
}

const posted = (api: ReturnType<typeof mount>): unknown => api.calls.find((c) => c.method === 'POST' && c.path === '/approvals/a-1/review')?.body;

describe('Approval page', () => {
  it('shows the detail of the request and posts the input that the component of the kind sets', async () => {
    const api = mount({ ...REQUEST, detail: { balance: 900 } });
    expect(await screen.findByText('balance 900')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Hash'), { target: { value: '0xabc' } });
    await decide('Approve');
    await waitFor(() => expect(posted(api)).toEqual({ decision: 'approve', reason: '', reviewedBy: null, input: { txHash: '0xabc' } }));
    await screen.findByText('approved');
    expect(screen.getByText('balance 900')).toBeTruthy();
  });

  it('posts no input with a rejection', async () => {
    const api = mount({ ...REQUEST, detail: null });
    fireEvent.change(await screen.findByLabelText('Hash'), { target: { value: '0xabc' } });
    await decide('Reject');
    await waitFor(() => expect(posted(api)).toEqual({ decision: 'reject', reason: '', reviewedBy: null }));
  });

  it('says that the detail did not load, and still offers the decision', async () => {
    mount({ ...REQUEST, detail: null, detailFailed: true });
    expect((await screen.findByText(/detail of this request did not load/)).getAttribute('role')).toBe('alert');
    expect(screen.getByRole('button', { name: 'Reject' })).toBeTruthy();
  });

  it('posts the reviewer that it showed with a rejection', async () => {
    const api = mount({ ...REQUEST, reviewedBy: 'u-2', detail: null });
    await decide('Reject');
    await waitFor(() => expect(posted(api)).toEqual({ decision: 'reject', reason: '', reviewedBy: 'u-2' }));
  });

  it('offers only a rejection for an approved request that stays open', async () => {
    mount({ ...REQUEST, reviewedBy: 'u-2', detail: null });
    expect(await screen.findByRole('button', { name: 'Reject' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
  });
});
