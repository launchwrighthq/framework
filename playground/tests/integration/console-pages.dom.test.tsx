// Every generic console page of an installed module mounts in jsdom for an operator who holds
// its leaf, against the real console API of the booted playground, and renders its title with no
// error. A planted page that throws on mount is the control: the check reports it.
import {
  activeNavItem,
  buildRouteTable,
  ConsoleApp,
  consolePage,
  createConsoleClient,
  createMemoryHistory,
  english,
  type PageEntry,
  sectionPages,
  tabParentOf,
} from '@launchwrighthq/console/react';
import { act, Component, createElement, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pageFiles } from 'virtual:lw-console-pages';
import { consolePages } from '../../apps/console/src/console.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The playground root. The gate runs Vitest from it; jsdom has no file URL helpers for import.meta.url. */
const PLAYGROUND = process.cwd();

type Answer = { status: number; headers: Record<string, string>; body: string };
let server: ViteDevServer;
let api: {
  boot: () => Promise<void>;
  signIn: (leaves: string[]) => Promise<{ cookie: string; held: string[] }>;
  request: (path: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<Answer>;
  close: () => Promise<void>;
};

beforeAll(async () => {
  server = await createServer({
    root: PLAYGROUND,
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
  });
  api = (await server.ssrLoadModule('/tests/support/console-server.mts')) as typeof api;
  await api.boot();
});
afterAll(async () => {
  await api?.close();
  await server?.close();
});

/** Records the errors of the page tree, as an error boundary of the project would. */
class Catch extends Component<{ errors: Error[]; children?: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override componentDidCatch(error: Error, _info: ErrorInfo): void {
    this.props.errors.push(error);
  }
  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

interface Mounted {
  errors: Error[];
  /** The text of the page header (the h1 of the shell). */
  title: string | null;
  notFound: boolean;
}

/** Mounts the console at `path` with `pages`, waits until no API call is open, and unmounts. */
async function mountAt(path: string, pages: PageEntry[], cookie: string, tenant: boolean): Promise<Mounted> {
  let open = 0;
  let calls = 0;
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    open += 1;
    calls += 1;
    try {
      const url = new URL(String(input), 'https://playground.test');
      const headers = { ...(init?.headers as Record<string, string> | undefined), cookie };
      const body = typeof init?.body === 'string' ? init.body : undefined;
      const a = await api.request(url.pathname + url.search, { method: init?.method ?? 'GET', headers, ...(body === undefined ? {} : { body }) });
      return new Response(a.status === 204 || a.body === '' ? null : a.body, { status: a.status, headers: a.headers });
    } finally {
      open -= 1;
    }
  };
  const errors: Error[] = [];
  const onError = (event: ErrorEvent): void => void errors.push(event.error instanceof Error ? event.error : new Error(String(event.message)));
  window.addEventListener('error', onError);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host, { onUncaughtError: (error) => void errors.push(error as Error) });
  try {
    const app = createElement(ConsoleApp, { pages, client: createConsoleClient({ fetch }), history: createMemoryHistory(path), tenant });
    await act(async () => root.render(createElement(Catch, { errors }, app)));
    // The shell loads /me, then the page loads its own data: wait until both settle.
    // Each round yields one event loop turn: the bound counts turns, not milliseconds.
    for (let i = 0; i < 100_000 && (calls < 2 || open > 0) && errors.length === 0; i += 1) {
      await act(async () => new Promise((resolve) => setImmediate(resolve)));
    }
    for (let i = 0; i < 20; i += 1) await act(async () => new Promise((resolve) => setImmediate(resolve)));
    // The console shell catches a page error and shows its crash screen: that counts too.
    const crash = host.querySelector('[data-testid="console-crash"] .lw-console-crash-message')?.textContent;
    if (crash !== null && crash !== undefined) errors.push(new Error(crash));
    return { errors, title: host.querySelector('h1')?.textContent ?? null, notFound: host.querySelector('[data-testid="console-not-found"]') !== null };
  } finally {
    await act(async () => root.unmount());
    host.remove();
    window.removeEventListener('error', onError);
  }
}

/** A route with each `:param` filled, so a detail page loads a row that does not exist. */
const concrete = (path: string): string => path.replace(/:[A-Za-z]+/g, '0190f0f0-0000-7000-8000-00000000abcd');

describe('console pages mount', () => {
  it('mounts every generic page of an installed module with no error for the holder of its leaf', async () => {
    const pages = await consolePages();
    const leaves = [...new Set(pages.map((p) => p.page.meta.permission).filter((p): p is string => p !== null))];
    const { cookie, held } = await api.signIn(leaves);
    const me = JSON.parse((await api.request('/v1/console/me', { method: 'GET', headers: { cookie } })).body) as { modules: string[]; permissions: string[] };

    const generic = pages.filter((p) => p.module !== undefined);
    const installed = generic.filter((p) => me.modules.includes(p.module as string));
    expect(installed.length).toBeGreaterThanOrEqual(16);
    type Mounted = { path: string; errors: string[]; notFound: boolean; title: string | null };
    const mounted: Mounted[] = [];
    const expected: Mounted[] = [];
    for (const entry of installed) {
      const { path, permission, scope, title, nav } = entry.page.meta;
      if (permission !== null && !held.includes(permission)) continue;
      const result = await mountAt(concrete(path), pages, cookie, scope === 'tenant');
      // A page that shows the tabs of its top entry takes the label of that entry as its heading.
      const table = buildRouteTable({ pages: sectionPages(pages), permissions: me.permissions, modules: me.modules, tenant: scope === 'tenant' });
      const tabs = tabParentOf(table, activeNavItem({ pathname: concrete(path) }, table), path);
      const heading = tabs?.label ?? title ?? nav?.label;
      mounted.push({ path, errors: result.errors.map((e) => e.message), notFound: result.notFound, title: result.title });
      // A page without a title or a nav label has no heading to compare.
      expected.push({ path, errors: [], notFound: false, title: heading === undefined ? result.title : english(heading) });
    }
    expect(mounted).toEqual(expected);
    expect(mounted.map((m) => m.path)).toHaveLength(installed.filter((p) => p.page.meta.permission === null || held.includes(p.page.meta.permission)).length);
    expect(mounted.length).toBeGreaterThanOrEqual(16);
  });

  it('reports a page that throws on mount', async () => {
    const boom: PageEntry = {
      module: 'console',
      page: {
        meta: consolePage({ path: '/boom', permission: null, nav: { group: 'operations', label: 'Boom' } }),
        default: () => {
          throw new Error('the page broke on mount');
        },
      },
    };
    const { cookie } = await api.signIn([]);
    const result = await mountAt('/boom', [...(await consolePages()), boom], cookie, false);
    expect(result.errors.map((e) => e.message)).toContain('the page broke on mount');
  });
});

describe('console page discovery and redirects', () => {
  it('lists a page file found by its suffix with no entry in the page list', async () => {
    expect(pageFiles.map(([file]) => file)).toContain('apps/console/src/pages/notes.page.tsx');
    const notes = (await consolePages()).filter((p) => p.page.meta.path === '/notes');
    expect(notes.map((p) => [p.module ?? null, p.page.meta.nav?.label])).toEqual([[null, 'Notes']]);
  });

  it('opens the moved page at an old path', async () => {
    const { cookie } = await api.signIn(['notes.read']);
    const result = await mountAt('/memos', await consolePages(), cookie, false);
    expect({ errors: result.errors.map((e) => e.message), notFound: result.notFound, title: result.title }).toEqual({ errors: [], notFound: false, title: 'Notes' });
  });
});
