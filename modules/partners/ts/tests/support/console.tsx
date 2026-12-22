/** @jsxImportSource react */
// The partner console and the operator console in jsdom: `ConsoleApp` with the pages of
// `partners`, a fetch that answers from fixtures by method and path, and the record of every call.
import { ConsoleApp, createConsoleClient, createMemoryHistory, type Me, type TenantOption } from '@launchwrighthq/console/react';
import { createToastStore } from '@launchwrighthq/ui/react';
import { render } from '@testing-library/react';
// The pages load here, because a dom test waits in fake time and a chunk arrives in real time.
import '../../src/console/services/bots.page.tsx';
import '../../src/console/services/partners.page.tsx';
import '../../src/partner/console/partner-members.page.tsx';
import '../../src/partner/console/partner-sessions.page.tsx';
import { PARTNERS_PAGES, partnerUserTab } from '../../src/console/services/pages.mts';
import { PARTNER_GROUPS, PARTNER_PAGES } from '../../src/partner/console/pages.mts';

export const TENANT = '0190f0f0-0000-7000-8000-000000000001';

export interface ConsoleCall {
  method: string;
  /** The path under the client base, without the query. */
  path: string;
  query: Record<string, string>;
  body: unknown;
}

/** The answers by `<METHOD> <path>`. A missing key answers 404; a preference read answers an empty value. */
export type Answers = Record<string, unknown>;

const baseMe = (permissions: string[]): Me => ({
  actor: { userId: 'u-1', tenantId: TENANT, via: 'session', impersonatorId: null },
  permissions,
  tenant: { id: TENANT },
  environment: 'production',
  version: '1.4.0',
  release: 'r1',
  modules: ['console', 'partners'],
});

function fixtureFetch(base: string, answers: Answers, calls: ConsoleCall[]) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://console.test');
    const path = url.pathname.slice(base.length);
    const method = init?.method ?? 'GET';
    calls.push({ method, path, query: Object.fromEntries(url.searchParams), body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined });
    const key = `${method} ${path}`;
    if (key in answers) {
      const answer = answers[key];
      return answer instanceof Response ? answer : Response.json(answer);
    }
    if (path.startsWith('/preferences/')) return Response.json({ key: decodeURIComponent(path.slice('/preferences/'.length)), value: null });
    return Response.json({ error: { code: 'http.not_found', message: 'Not found' } }, { status: 404 });
  };
}

// The toasts stay until the test ends: no dismiss timer outlives it.
const toasts = () => createToastStore({ setTimer: () => undefined, clearTimer: () => undefined });

/** Mounts the partner console at `url` for a person with these leaves. Gives the calls, in order. */
export function mountPartner(url: string, leaves: string[], answers: Answers, me: Partial<Me> = {}): ConsoleCall[] {
  const calls: ConsoleCall[] = [];
  const all: Answers = {
    'GET /me': { ...baseMe(leaves), kind: 'partner', features: ['campaigns'], operator: { name: 'Dan Kim', email: null, role: 'member' }, ...me },
    ...answers,
  };
  const client = createConsoleClient({ baseUrl: '/v1/partner-console', fetch: fixtureFetch('/v1/partner-console', all, calls) });
  render(<ConsoleApp kind="partner" groups={PARTNER_GROUPS} pages={PARTNER_PAGES} signIn={false} client={client} toasts={toasts()} history={createMemoryHistory(url)} />);
  return calls;
}

/**
 * Mounts the operator console at `url` for an operator with these leaves. `tenants` gives the
 * console a tenant switch with these brands. Gives the calls, in order.
 */
export function mountOperator(url: string, permissions: string[], answers: Answers, opts: { tenants?: TenantOption[] } = {}): ConsoleCall[] {
  const calls: ConsoleCall[] = [];
  const all: Answers = { 'GET /me': baseMe(['console.enter', ...permissions]), ...answers };
  const client = createConsoleClient({ fetch: fixtureFetch('/v1/console', all, calls) });
  const tenants = opts.tenants === undefined ? {} : { tenants: { list: () => Promise.resolve(opts.tenants ?? []), switchTo: () => undefined } };
  render(<ConsoleApp pages={PARTNERS_PAGES} userTabs={[partnerUserTab]} client={client} toasts={toasts()} history={createMemoryHistory(url)} {...tenants} />);
  return calls;
}

/** The text of each cell of a table row. */
export const cells = (row: Element | null): string[] => [...(row?.querySelectorAll('td') ?? [])].map((c) => c.textContent ?? '');

/**
 * The text of each cell as the grid means it: a time cell gives its exact time (the relative time
 * moves with the clock), and a person cell drops the initials of its avatar.
 */
export function shownCells(row: Element | null): string[] {
  return [...(row?.querySelectorAll('td') ?? [])].map((cell) => {
    const copy = cell.cloneNode(true) as Element;
    for (const avatar of copy.querySelectorAll('.lw-console-person-avatar')) avatar.remove();
    for (const time of copy.querySelectorAll('.lw-console-time-cell')) time.replaceWith(time.querySelector('[role="tooltip"]')?.textContent ?? '');
    return copy.textContent ?? '';
  });
}
