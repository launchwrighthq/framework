/** @jsxImportSource react */
// The mail outbox page of the console in jsdom: the rows, the state filter, and "Send again" on a
// failed row for an operator with mail.send.
import { ConsoleApp, createConsoleClient, createMemoryHistory, type Me } from '@launchwrighthq/console/react';
import { createToastStore } from '@launchwrighthq/ui/react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { OutboxRowView } from '../../../../src/console/index.mts';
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

function mount(permissions: string[], path = '/mail'): Call[] {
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
      const rows = url.searchParams.get('state') === 'failed' ? [FAILED] : [SENT, FAILED];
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

describe('Mail page', () => {
  it('lists the outbox rows with their state and last error', async () => {
    mount(['mail.read']);
    const table = await screen.findByRole('table', { name: 'Mail outbox' });
    const failed = (await within(table).findByText(FAILED.recipient)).closest('tr');
    expect(cells(failed)).toEqual([FAILED.kind, FAILED.recipient, 'failed', '3', 'smtp 550', FAILED.createdAt]);
  });

  it('asks the server for the rows of the state that the query names', async () => {
    const calls = mount(['mail.read'], '/mail?state=failed');
    await screen.findByText(FAILED.recipient);
    expect(calls.filter((c) => c.path === '/mail/outbox').map((c) => c.query)).toEqual(['?state=failed']);
  });

  it('sends a failed row again for an operator with mail.send', async () => {
    const calls = mount(['mail.read', 'mail.send']);
    fireEvent.click(await screen.findByRole('button', { name: `Send ${FAILED.id} again` }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual([`/mail/outbox/${FAILED.id}/resend`]));
    expect(screen.queryByRole('button', { name: `Send ${SENT.id} again` })).toBeNull();
  });

  it('shows no send button without mail.send', async () => {
    mount(['mail.read']);
    await screen.findByText(FAILED.recipient);
    expect(screen.queryByRole('button', { name: `Send ${FAILED.id} again` })).toBeNull();
  });
});
