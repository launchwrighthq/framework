// The console around a story: an operator with every leaf, a memory router, the confirm dialog and
// a client that answers from the story. No story asks a server.
import { createToastStore, Toaster } from '@launchwrighthq/ui/react';
import { type ReactNode, useState } from 'react';
import type { Me } from '../../../services/wire.mts';
import { createConsoleClient } from '../client.mts';
import { ConfirmProvider } from '../confirm.tsx';
import { ConsoleContext, type ConsoleContextValue } from '../context.tsx';
import { english } from '../i18n.mts';
import { createMemoryHistory, RouterProvider } from '../router.tsx';

/** One call of a story, with the path under `/v1/console`. */
export interface StoryCall {
  method: string;
  path: string;
  query: URLSearchParams;
}

/** Gives the JSON answer of a call or a promise of it, or undefined for a 404. A pending promise holds the read open. */
export type StoryAnswer = (call: StoryCall) => unknown;

export const STORY_ME: Me = {
  actor: { userId: 'u-1', tenantId: 't-1', via: 'session', impersonatorId: null },
  permissions: [],
  tenant: { id: 't-1' },
  environment: 'production',
  version: '1.4.0',
  release: 'r1',
  modules: ['console'],
};

const PREFERENCES = '/preferences/';

function storyFetch(answer: StoryAnswer): typeof globalThis.fetch {
  return async (input, init) => {
    const url = new URL(String(input), 'http://console.story');
    const path = url.pathname.replace(/^\/v1\/console/, '');
    // A grid reads its saved columns here. Null is "nothing saved".
    const unsaved = path.startsWith(PREFERENCES) ? { key: path.slice(PREFERENCES.length), value: null } : undefined;
    const body = (await answer({ method: init?.method ?? 'GET', path, query: url.searchParams })) ?? unsaved;
    if (body === undefined) return Response.json({ error: { code: 'http.not_found', message: `The story answers no ${path}` } }, { status: 404 });
    return Response.json(body);
  };
}

export interface StoryConsoleProps {
  answer?: StoryAnswer;
  me?: Partial<Me>;
  /** The path and query that the story starts on. */
  at?: string;
  children: ReactNode;
}

export function StoryConsole({ answer = () => undefined, me, at = '/', children }: StoryConsoleProps): ReactNode {
  const [value] = useState<ConsoleContextValue>(() => ({
    client: createConsoleClient({ fetch: storyFetch(answer) }),
    me: { ...STORY_ME, ...me },
    can: () => true,
    tenant: false,
    t: english,
    toasts: createToastStore(),
    refreshMe: () => undefined,
  }));
  const [history] = useState(() => createMemoryHistory(at));
  return (
    <RouterProvider history={history}>
      <ConfirmProvider>
        <ConsoleContext.Provider value={value}>
          {children}
          <Toaster store={value.toasts} />
        </ConsoleContext.Provider>
      </ConfirmProvider>
    </RouterProvider>
  );
}
