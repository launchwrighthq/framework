// Helpers of the jsdom tests: a fake console API and a wrapper with the console context.
import { createToastStore, Toaster } from '@launchwrighthq/ui/react';
import { screen, within } from '@testing-library/react';
import { type ReactNode, useContext } from 'react';
import { afterEach } from 'vitest';
import {
  ConfirmProvider,
  type ConsoleClient,
  ConsoleContext,
  type ConsoleContextValue,
  type ConsoleHistory,
  createConsoleClient,
  english,
  type Me,
  RouterProvider,
} from '../../src/react/index.mts';

/** For a query of a shell part that the CSS hides up to 1024 px, the fixed window width of jsdom: the rail button, the header tools, the crumbs. */
export const WIDE_ONLY = { hidden: true } as const;

export const T1 = '0190f0f0-0000-7000-8000-000000000001';

/** Every module the generic pages need, except `approvals`. */
export const MODULES = ['api', 'audit', 'auth', 'config', 'console', 'db', 'http', 'rbac', 'analytics', 'payments'];

export function meOf(permissions: string[], opts: Partial<Me> = {}): Me {
  return {
    actor: { userId: 'u-1', tenantId: T1, via: 'session', impersonatorId: null },
    permissions: [...permissions].sort(),
    tenant: { id: T1 },
    environment: 'production',
    version: '1.4.0',
    release: 'r1',
    modules: MODULES,
    ...opts,
  };
}

export interface FakeCall {
  method: string;
  path: string;
  search: URLSearchParams;
  body: unknown;
}

export type Route = (call: FakeCall) => { status?: number; body?: unknown; headers?: Record<string, string> } | undefined;

/** A fetch that answers from `routes` (first match wins) and records each call. A path with no answer is `http.not_found`. */
export function fakeApi(routes: Route[]): { client: ConsoleClient; calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://console.test');
    const call: FakeCall = {
      method: init?.method ?? 'GET',
      path: url.pathname.replace(/^\/v1\/console/, ''),
      search: url.searchParams,
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
    };
    calls.push(call);
    for (const route of routes) {
      const answer = route(call);
      if (answer === undefined) continue;
      return new Response(JSON.stringify(answer.body ?? null), {
        status: answer.status ?? 200,
        headers: { 'content-type': 'application/json', ...answer.headers },
      });
    }
    return new Response(JSON.stringify({ error: { code: 'http.not_found', message: 'Not found' } }), { status: 404 });
  };
  return { client: createConsoleClient({ fetch }), calls };
}

/** Answers `GET /preferences/:key` with null and echoes `PUT`. */
export const preferenceRoutes: Route = (c) => {
  if (!c.path.startsWith('/preferences/')) return undefined;
  const key = decodeURIComponent(c.path.slice('/preferences/'.length));
  return { body: { key, value: c.method === 'PUT' ? (c.body as { value: unknown }).value : null } };
};

/** A preference store that keeps each `PUT` for the next `GET`, as the server does. `saved` gives the first values. */
export function preferenceStore(saved = new Map<string, unknown>()): Route {
  return (c) => {
    if (!c.path.startsWith('/preferences/')) return undefined;
    const name = decodeURIComponent(c.path.slice('/preferences/'.length));
    if (c.method === 'PUT') saved.set(name, (c.body as { value: unknown }).value);
    return { body: { key: name, value: saved.get(name) ?? null } };
  };
}

/** Refuses each `POST` on `path` with `code`. */
export function refusePost(path: string, code: string): Route {
  return (c) => (c.method === 'POST' && c.path === path ? { status: 409, body: { error: { code, message: 'refused' } } } : undefined);
}

/** The text of every alert on the page, error toasts included, after `overlay` shows one. */
export async function alertsAfterRefusal(overlay: HTMLElement): Promise<Array<string | null>> {
  await within(overlay).findByRole('alert');
  return screen.getAllByRole('alert').map((alert) => alert.textContent);
}

/** The timers of the toasts that the tests push. Each test file that imports this helper clears them after each test. */
const toastTimers = new Set<ReturnType<typeof setTimeout>>();

afterEach(() => {
  for (const timer of toastTimers) clearTimeout(timer);
  toastTimers.clear();
});

/** A toast store whose dismiss timers end with the test. */
function testToasts(): ReturnType<typeof createToastStore> {
  return createToastStore({
    setTimer(fn, ms) {
      const timer = setTimeout(() => {
        toastTimers.delete(timer);
        fn();
      }, ms);
      toastTimers.add(timer);
      return timer;
    },
    clearTimer(handle) {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
      toastTimers.delete(handle as ReturnType<typeof setTimeout>);
    },
  });
}

/** The toast region of the shell, for a test inside `WithConsole`. */
export function Toasts(): ReactNode {
  const ctx = useContext(ConsoleContext);
  return ctx ? <Toaster store={ctx.toasts} /> : null;
}

/** The console context around a kit part, without the shell. */
export function WithConsole({ me, client, history, children }: { me: Me; client: ConsoleClient; history: ConsoleHistory; children: ReactNode }): ReactNode {
  const held = new Set(me.permissions);
  const value: ConsoleContextValue = {
    client,
    me,
    can: (p) => p === null || held.has(p),
    tenant: false,
    t: english,
    toasts: testToasts(),
    refreshMe: () => undefined,
  };
  return (
    <RouterProvider history={history}>
      <ConfirmProvider>
        <ConsoleContext.Provider value={value}>{children}</ConsoleContext.Provider>
      </ConfirmProvider>
    </RouterProvider>
  );
}
