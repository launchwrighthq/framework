/** @jsxImportSource react */
// The Audience page in a ConsoleApp on jsdom, with a fetch that answers each console path from the
// fixture answers and records every request URL. A function answer may return a promise, so a test
// can hold a read.
import { type AudienceCardDef, ConsoleApp, type ConsoleHistory, createConsoleClient, createMemoryHistory, type Me } from '@launchwrighthq/console/react';
import { createToastStore } from '@launchwrighthq/ui/react';
import { render } from '@testing-library/react';
// The pages load here, because a dom test waits in fake time and a chunk arrives in real time.
import '../../src/console/services/audience.page.tsx';
import { AUDIENCE_PAGES } from '../../src/console/services/pages.mts';
import { RANGES, rangeOptions } from '../../src/services/ranges.mts';
import { acquisition, DEVICES, GEO_NEW, GEO_REVENUE, LANGUAGES, REACH, SEO_PAGES, seoQueries, TENANT } from './answers.mts';

/** An answer per path under `/v1/console`. A function answer gets the request URL; undefined answers 404. */
export type Answers = Record<string, unknown | ((url: URL) => unknown | Promise<unknown>)>;

export const DEFAULT_ANSWERS: Answers = {
  '/audience/options': rangeOptions(RANGES),
  '/audience/geo': (url: URL) => (url.searchParams.get('metric') === 'revenue' ? GEO_REVENUE : GEO_NEW),
  '/audience/acquisition': (url: URL) =>
    acquisition((url.searchParams.get('by') ?? 'source') as Parameters<typeof acquisition>[0], url.searchParams.get('mode') === 'active' ? 'active' : 'new'),
  '/audience/devices': DEVICES,
  '/audience/reach': REACH,
  '/audience/languages': LANGUAGES,
  '/audience/seo/queries': (url: URL) => seoQueries(url.searchParams.get('engine')),
  '/audience/seo/pages': SEO_PAGES,
};

export interface MountOptions {
  modules?: string[];
  permissions?: string[];
  answers?: Answers;
  audienceCards?: readonly AudienceCardDef[];
  /** Default `/audience`. */
  path?: string;
}

export interface Mounted {
  /** The URL of every request, in order. */
  calls: URL[];
  history: ConsoleHistory;
}

export function mountAudience(opts: MountOptions = {}): Mounted {
  const me: Me = {
    actor: { userId: 'u-1', tenantId: TENANT, via: 'session', impersonatorId: null },
    permissions: ['console.enter', 'audience.read', ...(opts.permissions ?? [])],
    tenant: { id: TENANT },
    environment: 'production',
    version: '1.0.0',
    release: 'r1',
    modules: ['console', 'auth', 'analytics', 'audience', ...(opts.modules ?? [])],
  };
  const answers: Answers = { ...DEFAULT_ANSWERS, '/me': me, ...opts.answers };
  const calls: URL[] = [];
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input), 'http://console.test');
    calls.push(url);
    const path = url.pathname.replace(/^\/v1\/console/, '');
    // The grids read their saved layout and page size; the operator has saved none.
    if (path.startsWith('/preferences/')) return Response.json({ key: decodeURIComponent(path.slice('/preferences/'.length)), value: null });
    const answer = answers[path];
    if (answer === undefined) return Response.json({ error: { code: 'http.not_found', message: 'Not found' } }, { status: 404 });
    return Response.json(typeof answer === 'function' ? await (answer as (u: URL) => unknown)(url) : answer);
  };
  const history = createMemoryHistory(opts.path ?? '/audience');
  const toasts = createToastStore({ setTimer: () => undefined, clearTimer: () => undefined });
  render(
    <ConsoleApp
      pages={AUDIENCE_PAGES}
      client={createConsoleClient({ fetch })}
      toasts={toasts}
      history={history}
      staleBundle={false}
      {...(opts.audienceCards === undefined ? {} : { audienceCards: opts.audienceCards })}
    />,
  );
  return { calls, history };
}

/** The requests to one path. */
export function callsTo(calls: readonly URL[], path: string): URL[] {
  return calls.filter((u) => u.pathname === `/v1/console${path}`);
}
