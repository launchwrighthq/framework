/** @jsxImportSource react */
// The Realtime page and the realtime widgets in jsdom: the partner console with the Realtime page
// and the realtime widgets added, the operator console with the Realtime panel of one partner, a
// fetch that answers from fixtures, and a realtime answer with seeded presence.
import { ConsoleApp, consolePage, createConsoleClient, createMemoryHistory, type Me, type PageEntry } from '@launchwrighthq/console/react';
import { createToastStore } from '@launchwrighthq/ui/react';
import { render } from '@testing-library/react';
import type { RealtimeWire } from '../../../src/http/realtime.mts';
import { PartnerWidgetsContext } from '../../../src/partner/console/overview-catalogue.tsx';
import { PARTNER_GROUPS, PARTNER_PAGES } from '../../../src/partner/console/pages.mts';
import * as realtimePage from '../../../src/partner/console/partner-realtime.page.tsx';
import { REALTIME_WIDGETS } from '../../../src/partner/console/realtime-widgets.tsx';
import { OperatorPartnerScope } from '../../../src/partner/console/scope.tsx';
import { type Answers, type ConsoleCall, TENANT } from '../console.tsx';

export const AT = '2026-12-13T09:41:20.000Z';
const MINUTE_MS = 60_000;

/** A realtime answer: 37 online, 214 in 30 minutes, the minutes rising to 37, three sources and two shows. */
export function makeRealtime(overrides: Partial<RealtimeWire> = {}): RealtimeWire {
  const end = Date.parse(AT) - (Date.parse(AT) % MINUTE_MS);
  return {
    available: true,
    at: AT,
    now: 37,
    last30: 214,
    minutes: Array.from({ length: 30 }, (_, i) => ({ at: new Date(end - (29 - i) * MINUTE_MS).toISOString(), users: 8 + i })),
    countries: [
      { country: 'US', users: 11 },
      { country: 'DE', users: 6 },
      { country: null, users: 20 },
    ],
    sources: {
      kind: [
        { key: 'direct', label: 'Direct', users: 24 },
        { key: 'landing', label: 'Landing', users: 8 },
        { key: 'bot', label: 'Bot', users: 5 },
      ],
      channel: [{ key: 'youtube', label: 'youtube', users: 37 }],
      link: [
        { key: 'l-1', label: 'YouTube description', users: 25 },
        { key: 'l-2', label: 'Telegram channel', users: 12 },
      ],
      campaign: [{ key: '', label: 'No campaign', users: 37 }],
    },
    content: [
      { kind: 'show', kindLabel: 'Show', key: 's-1', title: 'Midnight Files', art: null, count: 9 },
      { kind: 'show', kindLabel: 'Show', key: 's-2', title: 'Cold Case Diaries', art: 'https://cdn.podcasts.example/cold-case.jpg', count: 6 },
    ],
    ...overrides,
  };
}

const me = (permissions: string[]): Me => ({
  actor: { userId: 'u-1', tenantId: TENANT, via: 'session', impersonatorId: null },
  permissions,
  tenant: { id: TENANT },
  environment: 'production',
  version: '1.4.0',
  release: 'r1',
  modules: ['console', 'partners'],
});

function answer(base: string, answers: Answers, calls: ConsoleCall[]) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://console.test');
    const path = url.pathname.slice(base.length);
    const method = init?.method ?? 'GET';
    calls.push({ method, path, query: Object.fromEntries(url.searchParams), body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined });
    const key = `${method} ${path}`;
    if (key in answers) return Response.json(answers[key]);
    if (path.startsWith('/preferences/')) return Response.json({ key: decodeURIComponent(path.slice('/preferences/'.length)), value: null });
    return Response.json({ error: { code: 'http.not_found', message: 'Not found' } }, { status: 404 });
  };
}

const toasts = () => createToastStore({ setTimer: () => undefined, clearTimer: () => undefined });

/** The partner pages with the Realtime page once. */
const partnerPages = (): PageEntry[] => [...PARTNER_PAGES.filter((p) => p.page.meta.path !== '/realtime'), { module: 'partners', page: realtimePage }];

/** Mounts the partner console at `url`, with the realtime widgets on the board. Gives the calls. */
export function mountRealtimePartner(url: string, leaves: string[], answers: Answers): ConsoleCall[] {
  const calls: ConsoleCall[] = [];
  const all: Answers = { 'GET /me': { ...me(leaves), kind: 'partner', features: ['campaigns'], operator: { name: 'Dan Kim', email: null, role: 'member' } }, ...answers };
  const client = createConsoleClient({ baseUrl: '/v1/partner-console', fetch: answer('/v1/partner-console', all, calls) });
  render(
    <PartnerWidgetsContext.Provider value={REALTIME_WIDGETS}>
      <ConsoleApp kind="partner" groups={PARTNER_GROUPS} pages={partnerPages()} signIn={false} client={client} toasts={toasts()} history={createMemoryHistory(url)} />
    </PartnerWidgetsContext.Provider>,
  );
  return calls;
}

const operatorTab = {
  meta: consolePage({ path: '/partners/:slug/realtime', permission: 'partners.read', title: 'Realtime' }),
  default: () => (
    <OperatorPartnerScope slug="mila-reads" write="partners.write">
      <realtimePage.RealtimePanel level={2} />
    </OperatorPartnerScope>
  ),
};

/** Mounts the operator console on the Realtime panel of partner `mila-reads`. Gives the calls. */
export function mountRealtimeOperator(permissions: string[], answers: Answers): ConsoleCall[] {
  const calls: ConsoleCall[] = [];
  const client = createConsoleClient({ fetch: answer('/v1/console', { 'GET /me': me(['console.enter', ...permissions]), ...answers }, calls) });
  render(<ConsoleApp pages={[{ module: 'partners', page: operatorTab }]} client={client} toasts={toasts()} history={createMemoryHistory('/partners/mila-reads/realtime')} />);
  return calls;
}
