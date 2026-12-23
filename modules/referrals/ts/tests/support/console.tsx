/** @jsxImportSource react */
// The Referrals console pages in jsdom: `ConsoleApp` with the referrals pages, a fetch that answers
// from fixtures by method and path, and the record of every call.
import { ConsoleApp, createConsoleClient, createMemoryHistory, type Me } from '@launchwrighthq/console/react';
import { createToastStore } from '@launchwrighthq/ui/react';
import { render } from '@testing-library/react';
// The pages load here, because a dom test waits in fake time and a chunk arrives in real time.
import '../../src/console/services/referrals.page.tsx';
import '../../src/console/services/referrals-network.page.tsx';
import '../../src/console/services/referrals-rates.page.tsx';
import { REFERRALS_PAGES } from '../../src/console/services/pages.mts';

export const TENANT = '0190f0f0-0000-7000-8000-000000000001';

export interface ConsoleCall {
  method: string;
  /** The path under `/v1/console`, without the query. */
  path: string;
  query: Record<string, string>;
  body: unknown;
}

/** The answers by `<METHOD> <path>`. A missing key answers 404; a preference read answers an empty value. */
export type Answers = Record<string, unknown>;

/** Mounts the console at `url` for an operator with `permissions`. Gives the calls, in order. */
export function mountReferrals(url: string, permissions: string[], answers: Answers): ConsoleCall[] {
  const me: Me = {
    actor: { userId: 'u-1', tenantId: TENANT, via: 'session', impersonatorId: null },
    permissions: ['console.enter', ...permissions],
    tenant: { id: TENANT },
    environment: 'production',
    version: '1.4.0',
    release: 'r1',
    modules: ['console', 'referrals'],
  };
  const all: Answers = { 'GET /me': me, ...answers };
  const calls: ConsoleCall[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://console.test');
    const path = url.pathname.replace(/^\/v1\/console/, '');
    const method = init?.method ?? 'GET';
    calls.push({ method, path, query: Object.fromEntries(url.searchParams), body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined });
    const key = `${method} ${path}`;
    if (key in all) return Response.json(all[key]);
    if (path.startsWith('/preferences/')) return Response.json({ key: decodeURIComponent(path.slice('/preferences/'.length)), value: null });
    return Response.json({ error: { code: 'http.not_found', message: 'Not found' } }, { status: 404 });
  };
  // The toasts stay until the test ends: no dismiss timer outlives it.
  const toasts = createToastStore({ setTimer: () => undefined, clearTimer: () => undefined });
  render(<ConsoleApp pages={REFERRALS_PAGES} client={createConsoleClient({ fetch })} toasts={toasts} history={createMemoryHistory(url)} />);
  return calls;
}

/** The text of each cell of a table row. */
export const cells = (row: Element | null): string[] => [...(row?.querySelectorAll('td') ?? [])].map((c) => c.textContent ?? '');
