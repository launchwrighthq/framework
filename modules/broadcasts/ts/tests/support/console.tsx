// The console context around a broadcasts page in jsdom, with a fake console API that answers from
// a list of routes and records each call with its body.
import {
  ConfirmProvider,
  type ConsoleClient,
  ConsoleContext,
  type ConsoleContextValue,
  createConsoleClient,
  createMemoryHistory,
  english,
  type Me,
  RouterProvider,
} from '@launchwrighthq/console/react';
import { createToastStore } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';

export interface FakeCall {
  method: string;
  path: string;
  body: unknown;
}

/** A console client whose fetch answers `<METHOD> <path>` (or `<path>` for any method) from `answers`. Another path is 404. */
export function fakeConsole(answers: Record<string, unknown>): { client: ConsoleClient; calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://console.test');
    const path = url.pathname.replace(/^\/v1\/console/, '');
    const method = init?.method ?? 'GET';
    calls.push({ method, path, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined });
    const key = `${method} ${path}` in answers ? `${method} ${path}` : path;
    if (key in answers) return Response.json(answers[key]);
    return Response.json({ error: { code: 'http.not_found', message: 'Not found' } }, { status: 404 });
  };
  return { client: createConsoleClient({ fetch }), calls };
}

const LEAVES = ['console.enter', 'broadcasts.read', 'broadcasts.write', 'broadcasts.send', 'broadcasts.templates.write'];

const ME: Me = {
  actor: { userId: 'u-1', tenantId: '0190f0f0-0000-7000-8000-000000000001', via: 'session', impersonatorId: null },
  permissions: LEAVES,
  tenant: { id: '0190f0f0-0000-7000-8000-000000000001' },
  environment: 'production',
  version: '1.4.0',
  release: 'r1',
  modules: ['console', 'broadcasts'],
};

/** The console context of an operator with every broadcasts leaf, at `path`. */
export function WithConsole({ client, path = '/broadcasts', children }: { client: ConsoleClient; path?: string; children: ReactNode }): ReactNode {
  const value: ConsoleContextValue = {
    client,
    me: ME,
    can: (p) => p === null || LEAVES.includes(p),
    tenant: false,
    t: english,
    toasts: createToastStore({ setTimer: () => 0, clearTimer: () => undefined }),
    refreshMe: () => undefined,
  };
  return (
    <RouterProvider history={createMemoryHistory(path)}>
      <ConfirmProvider>
        <ConsoleContext.Provider value={value}>{children}</ConsoleContext.Provider>
      </ConfirmProvider>
    </RouterProvider>
  );
}
