// The console context around a modals page in jsdom, with a fake console API that answers from a
// list of routes and records each call.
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
  search: URLSearchParams;
}

/** A console client whose fetch answers `GET <path>` from `answers` and records each call. Another path is 404. */
export function fakeConsole(answers: Record<string, unknown>): { client: ConsoleClient; calls: FakeCall[] } {
  const calls: FakeCall[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://console.test');
    const path = url.pathname.replace(/^\/v1\/console/, '');
    calls.push({ method: init?.method ?? 'GET', path, search: url.searchParams });
    if (path in answers) return Response.json(answers[path]);
    return Response.json({ error: { code: 'http.not_found', message: 'Not found' } }, { status: 404 });
  };
  return { client: createConsoleClient({ fetch }), calls };
}

const ME: Me = {
  actor: { userId: 'u-1', tenantId: '0190f0f0-0000-7000-8000-000000000001', via: 'session', impersonatorId: null },
  permissions: ['console.enter', 'modals.read'],
  tenant: { id: '0190f0f0-0000-7000-8000-000000000001' },
  environment: 'production',
  version: '1.4.0',
  release: 'r1',
  modules: ['console', 'modals'],
};

/** The console context of an operator with `modals.read`, at `path`. */
export function WithConsole({ client, path = '/modals', children }: { client: ConsoleClient; path?: string; children: ReactNode }): ReactNode {
  const value: ConsoleContextValue = {
    client,
    me: ME,
    can: (p) => p === null || ME.permissions.includes(p),
    tenant: false,
    t: english,
    toasts: createToastStore(),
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
