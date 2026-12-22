// ConsoleApp: reads `me`, builds the route table from the pages, the leaves and the installed
// modules, and renders the shell. Nothing renders before `me` answers (no SSR). The
// sign-in route renders without `me`.
import { Button, createToastStore, KitProvider } from '@launchwrighthq/ui/react';
import type { ToastStore } from '@launchwrighthq/ui/react';
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Me } from '../../services/wire.mts';
import type { ConsoleBrandOption } from './brand.tsx';
import { type ConsoleClient, ConsoleApiError, createConsoleClient } from './client.mts';
import { ConfirmProvider } from './confirm.tsx';
import { demoEntry } from './demo-hook.mts';
import { ConsoleEnter, type ConsoleEnterClient, ENTER_PATH, type FragmentSource } from './enter.tsx';
import { browserReturnStore, rememberReturn, type ReturnStore, returnPath } from './enter-return.mts';
import { ConsoleContext, type ConsoleContextValue } from './context.tsx';
import { clearPollCache, usePoll } from './data.mts';
import { english, type Translate } from './i18n.mts';
import type { PageEntry } from './page.mts';
import { sectionPages } from './page-sections.tsx';
import { type ReviewComponent, ReviewContext } from './review.tsx';
import { buildRouteTable, type RouteTable } from './route-table.mts';
import { checkHeaderItems, HeaderItemContext, type HeaderItemDef } from './header-items.tsx';
import { type ConsoleHistory, createBrowserHistory, RouterProvider, useLocation, useNavigate } from './router.tsx';
import { Shell, type TenantSwitch, TenantSwitchContext } from './shell.tsx';
import { ConsoleSignIn } from './sign-in.tsx';
import { type ConsoleSignInClient, createConsoleSignInClient } from './sign-in-client.mts';
import { nextPath, SIGN_IN_PATH, signInHref, signInText } from './sign-in-route.mts';
import { LoadingScreen, StatusScreen } from './screen.tsx';
import { withRouteLoading } from './loader-route.tsx';
import { createStaleBundleReload, type StaleBundleReload } from './stale-bundle.mts';
import { type UserTabDef, UserTabContext } from './user-tabs.tsx';
import { type WidgetDef, WidgetContext } from './widgets.tsx';
import { type AudienceCardDef, AudienceCardContext } from './audience-cards.tsx';
import './css/sidebar.css';
import './css/shell.css';
import './css/page.css';
import './css/read.css';
import './css/screen.css';

/** The enter route of a console that signs in by magic link (`/enter#t=<token>`). */
export interface ConsoleEnterRoute {
  /** Default `/enter`. */
  path?: string;
  /** Default: the `enter` call of `createConsoleSignInClient()`, `POST /auth/enter`. */
  client?: ConsoleEnterClient;
  /** The link of "Go home" on the expired screen. Default `/`. */
  home?: string;
  /** Default: the fragment of `window.location`. */
  fragment?: FragmentSource;
  /** Where the signed-out screen keeps the page to come back to after the link. Default `localStorage`. Null keeps none. */
  returnStore?: ReturnStore | null;
}

/** The sign-in route of the console. */
export interface ConsoleSignInRoute {
  /** Default `/sign-in`. */
  path?: string;
  /** Default: `createConsoleSignInClient()`, the `auth` routes under `/auth` of the same origin. */
  client?: ConsoleSignInClient;
}

export interface ConsoleAppProps {
  /** Generic pages (from `genericPages()`) first, then the project pages. */
  pages: readonly PageEntry[];
  /** True for the tenant console: `platform` pages are left out. Build it with `tenantConsole()` too, so they also leave the bundle. */
  tenant?: boolean;
  /** The console kind of the bundle, for example `partner`. Default `operator`. Only pages whose `kinds` list it mount. Build the bundle with `consoleKind()`, so the pages of other kinds also leave it. */
  kind?: string;
  /** The order of the sidebar groups of the kind, for example `['overview', 'grow', 'audience', 'money', 'setup']`. */
  groups?: readonly string[];
  /** The enter route of a magic link. Default: off. */
  enter?: ConsoleEnterRoute | false;
  /** Default: same origin, `/v1/console`. */
  client?: ConsoleClient;
  /** Default: the browser history. */
  history?: ConsoleHistory;
  widgets?: readonly WidgetDef[];
  /** The tabs that modules and the project add to the user page `/users/:id`, after the tabs of `auth`. */
  userTabs?: readonly UserTabDef[];
  /** The review components of the approval kinds. */
  reviews?: readonly ReviewComponent[];
  tenants?: TenantSwitch;
  /** Labels in another language. A key it gives back unchanged falls back to English. */
  translate?: Translate;
  /** The top of the sidebar: a wordmark or the product name. */
  brand?: ConsoleBrandOption;
  /** How often `me` is read again, so a revoked leaf removes its page. Default 30 s. */
  meIntervalMs?: number;
  toasts?: ToastStore;
  /** Refused: `consolePreset` of `build` stamps the release into the bundle, and the release banner reads it. */
  release?: never;
  /** Called on the first 401 answer of any console call, after the signed-out screen shows. For example, go to the sign-in page. */
  onUnauthorized?: () => void;
  /** Reloads the tab once when a lazy chunk is gone after a deploy. Default: `createStaleBundleReload()`. False turns it off. */
  staleBundle?: StaleBundleReload | false;
  /** The sign-in route with password and TOTP. Default: on at `/sign-in`. False turns it off, and the signed-out screen has no sign-in button. */
  signIn?: ConsoleSignInRoute | false;
  /** Product components in the header, before the tenant switcher, in list order. An item with a leaf shows only to a holder. */
  headerItems?: readonly HeaderItemDef[];
  /** Product cards of the Audience page of the `audience` module, each after a named framework card. */
  audienceCards?: readonly AudienceCardDef[];
  /** The sign-out button in the sidebar footer. Default: on. False removes it, for a project with its own sign-out page. */
  signOut?: ConsoleSignOut | false;
}

/** The sign-out button of the sidebar footer. */
export interface ConsoleSignOut {
  /** Default: the client of `signIn`, else `createConsoleSignInClient()`. A client without `signOut` falls back to that default. */
  client?: ConsoleSignInClient;
  /** The console path that opens after the sign-out, in place of the sign-in route. The session stays mounted. */
  to?: string;
}

/**
 * The signed-out screen, with a button to the sign-in route that comes back to this page. A
 * console that signs in by link only remembers this page, and the enter route opens it again.
 */
function SignedOut({ t, signInPath, brand, returns }: { t: Translate; signInPath: string | null; brand: ConsoleBrandOption; returns: ReturnStore | null }): ReactNode {
  const location = useLocation();
  const navigate = useNavigate();
  const here = `${location.pathname}${location.search}`;
  const remember = signInPath === null && returns !== null && here !== '/';
  useEffect(() => {
    if (remember) rememberReturn(here, { store: returns });
  }, [remember, here, returns]);
  const open = (): void => void navigate(signInHref(signInPath ?? '', here));
  return (
    <StatusScreen brand={brand} icon="lock" title={t('console.screen.signedOut')} text={t(remember ? 'console.shell.signedOutReturn' : 'console.shell.signedOut')} testId="console-signed-out">
      {signInPath === null ? null : <Button onClick={open}>{signInText(t)('console.signIn.open')}</Button>}
    </StatusScreen>
  );
}

interface SessionProps {
  app: ConsoleAppProps;
  client: ConsoleClient;
  t: Translate;
  toasts: ToastStore;
  staleBundle: StaleBundleReload | null;
  signInPath: string | null;
  /** The `auth` call of the sign-out button, or null for no button. */
  signOutCall: (() => Promise<void>) | null;
  /** The store of the page to come back to after a link, or null when the console keeps none. */
  returns: ReturnStore | null;
}

/** The route table of `me`: the pages of the console kind whose leaf, module and switch `me` holds. Null before `me` answers. */
function useRouteTable(app: ConsoleAppProps, me: Me | undefined, tenant: boolean): RouteTable | null {
  const pages = useMemo(() => sectionPages(withRouteLoading(app.pages)), [app.pages]);
  return useMemo(
    () =>
      me === undefined
        ? null
        : buildRouteTable({
            pages,
            permissions: me.permissions,
            modules: me.modules,
            tenant,
            ...(app.kind !== undefined ? { kind: app.kind } : {}),
            ...(me.features !== undefined ? { features: me.features } : {}),
            ...(app.groups !== undefined ? { groupOrder: app.groups } : {}),
          }),
    [me, pages, tenant, app.kind, app.groups],
  );
}

/** One signed-in session: `me`, the route table and the shell. A sign-in mounts a new one. */
function ConsoleSession({ app, client, t, toasts, staleBundle, signInPath, signOutCall, returns }: SessionProps): ReactNode {
  const meLoad = useCallback((signal: AbortSignal) => client.get<Me>('/me', undefined, signal), [client]);
  const me = usePoll(meLoad, app.meIntervalMs ?? 30_000);
  const tenant = app.tenant ?? false;
  const navigate = useNavigate();
  const [signedOut, setSignedOut] = useState(false);
  const ended = useRef(false);
  const onUnauthorized = useRef(app.onUnauthorized);
  onUnauthorized.current = app.onUnauthorized;

  const end = useCallback(() => {
    if (ended.current) return;
    ended.current = true;
    clearPollCache();
    setSignedOut(true);
    onUnauthorized.current?.();
  }, []);
  useEffect(() => client.onUnauthorized(end), [client, end]);

  // After a sign-out the sign-in route opens; with no route, the signed-out screen shows.
  const after = app.signOut === false ? undefined : app.signOut?.to;
  const signOut = useMemo(() => {
    if (signOutCall === null) return null;
    return async (): Promise<void> => {
      await signOutCall();
      if (after === undefined && signInPath === null) return end();
      clearPollCache();
      await navigate(after ?? signInPath ?? '/');
    };
  }, [signOutCall, signInPath, after, end, navigate]);

  // A new tenant of `me` drops the answers of the tenant before. The shell below remounts on it.
  const tenantId = me.data?.tenant.id;
  const shownTenant = useRef(tenantId);
  if (tenantId !== undefined && shownTenant.current !== tenantId) {
    if (shownTenant.current !== undefined) clearPollCache();
    shownTenant.current = tenantId;
  }

  const table = useRouteTable(app, me.data, tenant);

  const value = useMemo<ConsoleContextValue | null>(() => {
    if (me.data === undefined) return null;
    const held = new Set(me.data.permissions);
    return { client, me: me.data, can: (p) => p === null || held.has(p), tenant, t, toasts, refreshMe: me.refresh };
  }, [client, me.data, tenant, t, toasts, me.refresh]);

  const status = me.error instanceof ConsoleApiError ? me.error.status : undefined;
  if (status === 401 || signedOut) return <SignedOut t={t} signInPath={signInPath} brand={app.brand} returns={returns} />;
  if (status === 403) {
    return <StatusScreen brand={app.brand} icon="shield" title={t('console.screen.noAccess')} text={t('console.shell.noAccess')} testId="console-no-access" />;
  }
  if (value !== null && table !== null) {
    return (
      <ConsoleContext.Provider value={value}>
        <WidgetContext.Provider value={app.widgets ?? []}>
          <UserTabContext.Provider value={app.userTabs ?? []}>
            <ReviewContext.Provider value={app.reviews ?? []}>
              <TenantSwitchContext.Provider value={app.tenants ?? null}>
                <AudienceCardContext.Provider value={app.audienceCards ?? []}>
                  <HeaderItemContext.Provider value={app.headerItems ?? []}>
                    <Shell key={value.me.tenant.id} table={table} brand={app.brand} staleBundle={staleBundle} signOut={signOut} />
                  </HeaderItemContext.Provider>
                </AudienceCardContext.Provider>
              </TenantSwitchContext.Provider>
            </ReviewContext.Provider>
          </UserTabContext.Provider>
        </WidgetContext.Provider>
      </ConsoleContext.Provider>
    );
  }
  if (me.error) {
    return (
      <StatusScreen
        brand={app.brand}
        icon="triangle-alert"
        role="alert"
        title={t('console.screen.failed')}
        text={t('console.shell.failed', { message: me.error.message })}
        testId="console-failed"
      >
        <Button variant="secondary" onClick={me.refresh}>
          {t('console.shell.retry')}
        </Button>
      </StatusScreen>
    );
  }
  return <LoadingScreen brand={app.brand} label={t('console.shell.loading')} />;
}

/** The sign-out call of `client`, else of the default client of the `auth` routes under `/auth`. */
function signOutOf(client: ConsoleSignInClient | undefined): () => Promise<void> {
  return client?.signOut?.bind(client) ?? createConsoleSignInClient().signOut;
}

/** The enter route with its defaults. A client without `enter` falls back to the default client of the `auth` routes. */
function enterRoute(route: ConsoleEnterRoute): { path: string; client: ConsoleEnterClient; home: string; returns: ReturnStore | null; fragment?: FragmentSource } {
  return {
    path: route.path ?? ENTER_PATH,
    client: route.client ?? { enter: createConsoleSignInClient().enter },
    home: route.home ?? '/',
    returns: route.returnStore === undefined ? browserReturnStore() : route.returnStore,
    ...(route.fragment !== undefined ? { fragment: route.fragment } : {}),
  };
}

/** The status line of the loading screen in the language of `translate`, else in English. */
function loadingLabel(translate: Translate | undefined): string {
  const own = translate?.('console.shell.loading');
  return own !== undefined && own !== 'console.shell.loading' ? own : english('console.shell.loading');
}

/** The demo console of a build with the `consoleDemo` plugin, else null. */
const DemoEntry = demoEntry === null ? null : lazy(demoEntry);

/** The console. A demo build of `lw example build` renders it on recorded data, with a banner and the UI elements pages. */
export function ConsoleApp(props: ConsoleAppProps): ReactNode {
  if ('release' in props) {
    throw new Error('ConsoleApp: the release prop is removed. consolePreset stamps the release into the bundle (LW_RELEASE). Remove the prop.');
  }
  if (DemoEntry === null) return <ConsoleRoot {...props} />;
  return (
    <Suspense fallback={<LoadingScreen brand={props.brand} label={loadingLabel(props.translate)} />}>
      <DemoEntry app={props} root={ConsoleRoot} />
    </Suspense>
  );
}

/** The console with no demo switch: the routes, the session and the shell. */
export function ConsoleRoot(props: ConsoleAppProps): ReactNode {
  checkHeaderItems(props.headerItems ?? []);
  const [client] = useState(() => props.client ?? createConsoleClient());
  const [history] = useState(() => props.history ?? createBrowserHistory());
  const [toasts] = useState(() => props.toasts ?? createToastStore());
  const [signIn] = useState(() =>
    props.signIn === false ? null : { path: props.signIn?.path ?? SIGN_IN_PATH, client: props.signIn?.client ?? createConsoleSignInClient() },
  );
  const [signOutCall] = useState(() => (props.signOut === false ? null : signOutOf(props.signOut?.client ?? signIn?.client)));
  const [enter] = useState(() => (props.enter === undefined || props.enter === false ? null : enterRoute(props.enter)));
  const translate = props.translate;
  const t = useCallback<Translate>(
    (key, vars) => {
      const own = translate?.(key, vars);
      return own !== undefined && own !== key ? own : english(key, vars);
    },
    [translate],
  );
  const [staleBundle] = useState(() => (props.staleBundle === false ? null : (props.staleBundle ?? createStaleBundleReload())));
  useEffect(() => staleBundle?.arm(), [staleBundle]);
  const location = useSyncExternalStore(history.subscribe, history.location, history.location);
  const [session, setSession] = useState(0);

  const signedIn = useCallback(() => {
    clearPollCache();
    setSession((n) => n + 1);
    void history.navigate(nextPath(location.search, signIn?.path ?? SIGN_IN_PATH), { replace: true });
  }, [history, location.search, signIn]);

  const entered = useCallback(() => {
    clearPollCache();
    setSession((n) => n + 1);
    void history.navigate(returnPath(location.search, enter?.path ?? ENTER_PATH, { store: enter?.returns ?? null }), { replace: true });
  }, [history, location.search, enter]);

  const body =
    enter !== null && location.pathname === enter.path ? (
      <ConsoleEnter client={enter.client} t={t} onEntered={entered} brand={props.brand} home={enter.home} {...(enter.fragment !== undefined ? { fragment: enter.fragment } : {})} />
    ) : signIn !== null && location.pathname === signIn.path ? (
      <ConsoleSignIn client={signIn.client} t={t} onSignedIn={signedIn} brand={props.brand} />
    ) : (
      <ConsoleSession
        key={session}
        app={props}
        client={client}
        t={t}
        toasts={toasts}
        staleBundle={staleBundle}
        signInPath={signIn?.path ?? null}
        signOutCall={signOutCall}
        returns={enter?.returns ?? null}
      />
    );

  return (
    <KitProvider>
      <RouterProvider history={history}>
        <ConfirmProvider okLabel={t('console.confirm.ok')} cancelLabel={t('console.confirm.cancel')}>
          {body}
        </ConfirmProvider>
      </RouterProvider>
    </KitProvider>
  );
}
