/** @jsxImportSource react */
// The mail outbox page of the console in jsdom: the rows, the state chips, and "Send again" on a
// failed row for an operator with mail.send.
import { ConsoleApp, createConsoleClient, createMemoryHistory, type Me } from '@launchwrighthq/console/react';
import { createToastStore } from '@launchwrighthq/ui/react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { OutboxRowView } from '../../../../src/console/index.mts';
// The pages load here, because a dom test waits in fake time and a chunk arrives in real time.
import '../../../../src/console/services/mail.page.tsx';
import { MAIL_PAGES } from '../../../../src/console/services/pages.mts';

afterEach(() => cleanup());

const TENANT = '0190f0f0-0000-7000-8000-000000000001';
const row = (over: Partial<OutboxRowView>): OutboxRowView => ({
  id: '0190f0f0-0000-7000-8000-0000000000a1',
  kind: 'auth.magic-link',
  recipient: 'ada@example.com',
  state: 'sent',
  attempts: 1,
  lastError: null,
  driver: 'smtp',
  messageId: 'm-1',
  availableAt: '2026-12-02T10:00:00.000Z',
  sentAt: '2026-12-02T10:00:01.000Z',
  createdAt: '2026-12-02T10:00:00.000Z',
  ...over,
});
const SENT = row({});
const FAILED = row({ id: '0190f0f0-0000-7000-8000-0000000000a2', recipient: 'bob@example.com', state: 'failed', attempts: 3, lastError: 'smtp 550', sentAt: null });

interface Call {
  method: string;
  path: string;
  query: string;
}

function mount(permissions: string[], path = '/mail', outbox: OutboxRowView[] = [SENT, FAILED]): Call[] {
  const me: Me = {
    actor: { userId: 'u-1', tenantId: TENANT, via: 'session', impersonatorId: null },
    permissions: ['console.enter', ...permissions],
    tenant: { id: TENANT },
    environment: 'production',
    version: '1.4.0',
    release: 'r1',
    modules: ['console', 'mail'],
  };
  const calls: Call[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://console.test');
    const call = { method: init?.method ?? 'GET', path: url.pathname.replace(/^\/v1\/console/, ''), query: url.search };
    calls.push(call);
    if (call.path === '/me') return Response.json(me);
    if (call.method === 'GET' && call.path === '/mail/outbox') {
      const state = url.searchParams.get('state');
      const rows = state === null ? outbox : outbox.filter((r) => r.state === state);
      return Response.json({ rows, total: rows.length });
    }
    if (call.method === 'POST' && call.path === `/mail/outbox/${FAILED.id}/resend`) return Response.json({ ...FAILED, state: 'pending' });
    return Response.json({ error: { code: 'http.not_found', message: 'Not found' } }, { status: 404 });
  };
  // The toasts stay until the test ends: no dismiss timer outlives it.
  const toasts = createToastStore({ setTimer: () => undefined, clearTimer: () => undefined });
  render(<ConsoleApp pages={MAIL_PAGES} client={createConsoleClient({ fetch })} toasts={toasts} history={createMemoryHistory(path)} />);
  return calls;
}

const cells = (tr: HTMLElement | null): string[] => [...(tr?.querySelectorAll('td') ?? [])].map((c) => c.textContent ?? '');

/** The grid row of a recipient. */
async function rowOf(recipient: string): Promise<HTMLElement> {
  const table = await screen.findByRole('table', { name: 'Mail outbox' });
  return (await within(table).findByText(recipient)).closest('tr') as HTMLElement;
}

describe('Mail page', () => {
  it('lists the outbox rows with a state pill, the last error and the relative time of each', async () => {
    mount(['mail.read']);
    const failed = await rowOf(FAILED.recipient);
    expect(cells(failed).slice(0, 5)).toEqual([FAILED.kind, FAILED.recipient, 'Failed', '3', 'smtp 550']);
    expect(failed.querySelector('.lw-console-pill')?.getAttribute('data-tone')).toBe('error');
    expect(failed.querySelector('time')?.getAttribute('datetime')).toBe(FAILED.createdAt);
  });

  it('draws the states as chips, the one of the query pressed', async () => {
    mount(['mail.read'], '/mail?state=failed');
    const chips = await screen.findByRole('group', { name: 'State' });
    expect(within(chips).getAllByRole('button').map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([
      ['All', 'false'],
      ['Pending', 'false'],
      ['Sent', 'false'],
      ['Failed', 'true'],
    ]);
  });

  it('asks the server for the rows of the state that the query names', async () => {
    const calls = mount(['mail.read'], '/mail?state=failed');
    await screen.findByText(FAILED.recipient);
    expect(calls.filter((c) => c.path === '/mail/outbox').map((c) => c.query)).toEqual(['?state=failed']);
  });

  it('sends a failed row again from its row menu for an operator with mail.send', async () => {
    const calls = mount(['mail.read', 'mail.send']);
    const failed = await rowOf(FAILED.recipient);
    fireEvent.click(within(failed).getByRole('button', { name: 'Row actions' }));
    fireEvent.click(within(failed).getByRole('menuitem', { name: 'Send again' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual([`/mail/outbox/${FAILED.id}/resend`]));
    expect(within(await rowOf(SENT.recipient)).queryByRole('button', { name: 'Row actions' })).toBeNull();
  });

  it('shows no row menu without mail.send', async () => {
    mount(['mail.read']);
    const failed = await rowOf(FAILED.recipient);
    expect(within(failed).queryByRole('button', { name: 'Row actions' })).toBeNull();
  });

  it('shows the empty state with an icon and a refresh when the outbox has no mail', async () => {
    mount(['mail.read'], '/mail', []);
    const empty = (await screen.findByText('The outbox has no mail.')).closest('.lw-console-empty') as HTMLElement;
    expect(empty.querySelector('.lw-empty-state__icon svg[data-icon="mail"]')).not.toBeNull();
    expect(within(empty).getByRole('button', { name: 'Refresh' })).toBeTruthy();
    expect(screen.queryByRole('table', { name: 'Mail outbox' })).toBeNull();
  });
});
