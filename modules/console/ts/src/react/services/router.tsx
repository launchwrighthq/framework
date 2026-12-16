// A small router for the console. The console is a SPA with one flat route table that the shell
// builds from page meta, so it needs path matching, links, search params and navigation blockers,
// and nothing else. Own code keeps the route table a plain array that a test can read.
import {
  type AnchorHTMLAttributes,
  createContext,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';

export interface ConsoleLocation {
  pathname: string;
  search: string;
}

/** Asks the user whether to leave. Resolves true to go on. */
export type Blocker = () => Promise<boolean>;

export interface NavigateOptions {
  replace?: boolean;
}

/** The history the router reads and writes. `createBrowserHistory` in an app, `createMemoryHistory` in a test. */
export interface ConsoleHistory {
  location(): ConsoleLocation;
  subscribe(listener: () => void): () => void;
  /** Goes to `to` (a path with an optional `?search`). Blockers run first. Resolves false when a blocker kept the page. */
  navigate(to: string, opts?: NavigateOptions): Promise<boolean>;
  /** Adds a blocker. Returns the remove function. */
  block(blocker: Blocker): () => void;
  /** The `href` of a link to `to`. Default: `to` as it is. A history under a base path adds the base. */
  href?(to: string): string;
}

export interface BrowserHistoryOptions {
  /** The URL path that the console serves under, such as `/examples/admin/`. Default `/`. Locations and links stay paths of the console. */
  base?: string;
}

/** The base path with no trailing `/`, or `''` for the root. */
function basePrefix(base: string | undefined): string {
  return (base ?? '/').replace(/\/+$/, '');
}

function split(to: string): ConsoleLocation {
  const i = to.indexOf('?');
  return i < 0 ? { pathname: to || '/', search: '' } : { pathname: to.slice(0, i) || '/', search: to.slice(i) };
}

async function passes(blockers: Set<Blocker>): Promise<boolean> {
  for (const b of [...blockers]) if (!(await b())) return false;
  return true;
}

/** A history in memory, for tests and previews. */
export function createMemoryHistory(initial = '/'): ConsoleHistory & { entries: ConsoleLocation[] } {
  const listeners = new Set<() => void>();
  const blockers = new Set<Blocker>();
  let current = split(initial);
  const entries = [current];
  return {
    entries,
    location: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async navigate(to, opts) {
      const next = split(to);
      if (next.pathname !== current.pathname && !(await passes(blockers))) return false;
      current = next;
      if (opts?.replace) entries[entries.length - 1] = next;
      else entries.push(next);
      for (const l of [...listeners]) l();
      return true;
    },
    block(blocker) {
      blockers.add(blocker);
      return () => blockers.delete(blocker);
    },
  };
}

/**
 * The browser history. A blocker runs before a link or `navigate` leaves the page, and on the
 * browser Back and Forward buttons: the router puts the old URL back, asks, and then goes on.
 * The browser asks its own question when the tab closes while a blocker is active.
 */
export function createBrowserHistory(win: Window = window, opts: BrowserHistoryOptions = {}): ConsoleHistory {
  const listeners = new Set<() => void>();
  const blockers = new Set<Blocker>();
  const prefix = basePrefix(opts.base);
  // A path outside the base stays as it is, so the console shows its not-found page.
  const inside = (pathname: string): string => (prefix !== '' && (pathname === prefix || pathname.startsWith(`${prefix}/`)) ? pathname.slice(prefix.length) || '/' : pathname);
  const href = (to: string): string => `${prefix}${to.startsWith('/') ? to : `/${to}`}`;
  const read = (): ConsoleLocation => ({ pathname: inside(win.location.pathname), search: win.location.search });
  let current: ConsoleLocation = read();
  const emit = (): void => {
    current = read();
    for (const l of [...listeners]) l();
  };
  let restoring = false;
  win.addEventListener('popstate', () => {
    if (restoring) {
      restoring = false;
      return;
    }
    const target = `${win.location.pathname}${win.location.search}`;
    if (blockers.size === 0 || inside(win.location.pathname) === current.pathname) {
      emit();
      return;
    }
    const back = href(`${current.pathname}${current.search}`);
    win.history.pushState(null, '', back);
    void passes(blockers).then((ok) => {
      if (!ok) return;
      win.history.pushState(null, '', target);
      emit();
    });
  });
  win.addEventListener('beforeunload', (event) => {
    if (blockers.size > 0) event.preventDefault();
  });
  return {
    location: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async navigate(to, opts) {
      const next = split(to);
      if (next.pathname !== current.pathname && !(await passes(blockers))) return false;
      if (opts?.replace) win.history.replaceState(null, '', href(to));
      else win.history.pushState(null, '', href(to));
      emit();
      return true;
    },
    block(blocker) {
      blockers.add(blocker);
      return () => blockers.delete(blocker);
    },
    href,
  };
}

/** The params of `pattern` (`/approvals/:id`) in `pathname`, or null when it does not match. */
export function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const want = pattern.split('/').filter(Boolean);
  const have = pathname.split('/').filter(Boolean);
  if (want.length !== have.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < want.length; i += 1) {
    const w = want[i] as string;
    const h = have[i] as string;
    if (w.startsWith(':')) params[w.slice(1)] = decodeURIComponent(h);
    else if (w !== h) return null;
  }
  return params;
}

interface RouterValue {
  history: ConsoleHistory;
  params: Record<string, string>;
}

const RouterContext = createContext<RouterValue | null>(null);

export function RouterProvider({ history, children }: { history: ConsoleHistory; children: ReactNode }): ReactNode {
  const value = useMemo(() => ({ history, params: {} }), [history]);
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

/** Gives the params of the matched route to the page below it. */
export function RouteParams({ params, children }: { params: Record<string, string>; children: ReactNode }): ReactNode {
  const parent = useRouter();
  const value = useMemo(() => ({ history: parent.history, params }), [parent.history, params]);
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

function useRouter(): RouterValue {
  const value = useContext(RouterContext);
  if (value === null) throw new Error('A console router hook runs outside <RouterProvider>.');
  return value;
}

export function useHistory(): ConsoleHistory {
  return useRouter().history;
}

export function useLocation(): ConsoleLocation {
  const { history } = useRouter();
  return useSyncExternalStore(history.subscribe, history.location, history.location);
}

export function useParams(): Record<string, string> {
  return useRouter().params;
}

export function useNavigate(): (to: string, opts?: NavigateOptions) => Promise<boolean> {
  const { history } = useRouter();
  return useCallback((to, opts) => history.navigate(to, opts), [history]);
}

/**
 * The search params of the URL, and a setter. The setter keeps the path and replaces the history
 * entry by default, so a filter change does not fill the Back button.
 */
export function useSearchParams(): [URLSearchParams, (next: URLSearchParams, opts?: NavigateOptions) => void] {
  const location = useLocation();
  const navigate = useNavigate();
  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const set = useCallback(
    (next: URLSearchParams, opts?: NavigateOptions) => {
      const text = next.toString();
      void navigate(`${location.pathname}${text ? `?${text}` : ''}`, { replace: opts?.replace ?? true });
    },
    [navigate, location.pathname],
  );
  return [params, set];
}

/** Adds a blocker while `when` is true. */
export function useBlocker(when: boolean, ask: Blocker): void {
  const { history } = useRouter();
  const latest = useRef(ask);
  latest.current = ask;
  useEffect(() => (when ? history.block(() => latest.current()) : undefined), [history, when]);
}

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: string;
}

/** An `<a>` that navigates in the app on a plain left click. */
export function Link({ to, onClick, children, ...rest }: LinkProps): ReactNode {
  const navigate = useNavigate();
  const { history } = useRouter();
  const handle = (event: MouseEvent<HTMLAnchorElement>): void => {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void navigate(to);
  };
  return (
    <a {...rest} href={history.href?.(to) ?? to} onClick={handle}>
      {children}
    </a>
  );
}
