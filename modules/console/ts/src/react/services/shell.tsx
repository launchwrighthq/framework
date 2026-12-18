// The shell: the sidebar from the route table, the header with the breadcrumb, the page counters,
// the header items, the last update time, the tenant switcher, the environment pill, the refresh
// button and the theme switch, the page title row with the tabs of a top entry, the page in an
// error boundary, the toasts, and the impersonation and release banners.
import { Badge, type BadgeTone, Button, SectionHead, Select, Toaster } from '@launchwrighthq/ui/react';
import { Component, createContext, Fragment, type ReactNode, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { bundleRelease } from './bundle-stamp.mts';
import { errorText } from './client.mts';
import { useConsole } from './context.tsx';
import { clearPollCache, refreshAll, usePoll } from './data.mts';
import { HeaderItems, LastUpdate } from './header-items.tsx';
import { Icon } from './icons.tsx';
import { activeNavItem, crumbTrail, navParentOf, tabParentOf } from './nav-active.mts';
import { Landing } from './landing.tsx';
import { HeaderSlotContext, type PageHead, PageHeadContext, PageActionsContext, usePageActionsSlot } from './page-actions.tsx';
import { type ConsoleRoute, landingPath, type NavItem, type NavParent, resolveRoute, type RouteTable } from './route-table.mts';
import { Link, RouteParams, useLocation } from './router.tsx';
import { SIDEBAR_ID, Sidebar, useSidebarRail } from './sidebar.tsx';
import { isStaleChunk, type StaleBundleReload } from './stale-bundle.mts';
import { ThemeSwitch } from './theme-switch.tsx';

export interface TenantOption {
  id: string;
  name: string;
}

/** How the operator changes tenant. The project decides: a header, a subdomain or a path. */
export interface TenantSwitch {
  list(): Promise<TenantOption[]>;
  switchTo(tenantId: string): void;
}

export const TenantSwitchContext = createContext<TenantSwitch | null>(null);

export interface TenantSwitchState {
  /** The tenant of `me`. */
  current: string;
  tenants: TenantOption[];
  /** False when the project gave no `TenantSwitch`. */
  available: boolean;
  switchTo(tenantId: string): void;
}

/** The tenant switcher hook: the current tenant, the tenants the operator can open, and the switch. */
export function useTenantSwitch(): TenantSwitchState {
  const { me } = useConsole();
  const sw = useContext(TenantSwitchContext);
  const poll = usePoll(() => (sw ? sw.list() : Promise.resolve([])), null, { skip: sw === null });
  return {
    current: me.tenant.id,
    tenants: poll.data ?? [],
    available: sw !== null,
    switchTo: (id) => {
      clearPollCache();
      sw?.switchTo(id);
    },
  };
}

/** The badge tone of an environment: production stands out. */
export function environmentTone(env: string): BadgeTone {
  if (env === 'production' || env === 'prod') return 'error';
  if (env === 'staging') return 'warning';
  return 'neutral';
}

/** The environment as a coloured pill. The version and the release id of the server stamp are its title and hidden text. */
export function EnvironmentBadge(): ReactNode {
  const { me } = useConsole();
  const stamp = `${me.version} (${me.release})`;
  return (
    <span className="lw-console-environment" title={stamp}>
      <Badge tone={environmentTone(me.environment)} className="lw-console-env-pill" data-environment={me.environment}>
        {me.environment}
      </Badge>
      <span className="lw-console-version" data-release={me.release}>
        {stamp}
      </span>
    </span>
  );
}

function TenantSwitcher(): ReactNode {
  const { t } = useConsole();
  const sw = useTenantSwitch();
  if (!sw.available || sw.tenants.length < 2) return null;
  return (
    <Select
      label={t('console.shell.tenant')}
      options={sw.tenants.map((x) => ({ value: x.id, label: x.name }))}
      value={sw.current}
      onChange={(e) => sw.switchTo(e.target.value)}
    />
  );
}

/**
 * True when the server runs another release than this bundle. Inequality, not order: a rollback is
 * another release too. A `dev` or empty bundle release is a local build, and a null server release
 * says nothing, so both give false.
 */
export function isBundleStale(bundle: string | null | undefined, deployed: string | null): boolean {
  return bundle !== null && bundle !== undefined && bundle !== '' && bundle !== 'dev' && deployed !== null && deployed !== bundle;
}

/**
 * Shows a banner when the server release differs from the release that the build preset stamped
 * into this bundle. The server release is the last `x-lw-release` answer header, else
 * `me.release`. So a stale bundle that loads after a deploy shows the banner at once.
 */
export function ReleaseToast(): ReactNode {
  const { client, me, t } = useConsole();
  const bundle = bundleRelease();
  const subscribe = useCallback((listener: () => void) => client.onRelease(() => listener()), [client]);
  const read = (): string | null => client.release() ?? me.release;
  const deployed = useSyncExternalStore(subscribe, read, read);
  if (!isBundleStale(bundle, deployed)) return null;
  return (
    <div className="lw-console-banner" role="status" data-release={deployed ?? undefined}>
      <span>{t('console.shell.release')}</span>
      <Button size="sm" onClick={() => window.location.reload()}>
        {t('console.shell.reload')}
      </Button>
    </div>
  );
}

/** Closes the window that a Log in as session opened. A window that the script did not open stays, and shows the signed-out screen. */
function closeWindow(): void {
  window.close();
}

/**
 * The banner of a Log in as session of a console kind: whose console, who is in it, and End. End
 * signs the session out and closes the window that the operator console opened.
 */
function LoginAsBanner({ loginAs, signOut, close }: { loginAs: { org: string; operator: string | null }; signOut: (() => Promise<void>) | null; close: () => void }): ReactNode {
  const { t, toasts } = useConsole();
  const [busy, setBusy] = useState(false);
  const end = (): void => {
    setBusy(true);
    (signOut ?? (() => Promise.resolve()))().then(
      () => {
        setBusy(false);
        close();
      },
      (err: unknown) => {
        setBusy(false);
        toasts.push({ message: t('console.write.failed', { message: errorText(err) }), tone: 'error' });
      },
    );
  };
  const text = loginAs.operator === null ? t('console.shell.loginAsUnnamed', { org: loginAs.org }) : t('console.shell.loginAs', { org: loginAs.org, operator: loginAs.operator });
  return (
    <div className="lw-console-banner lw-console-impersonation" role="alert" data-testid="console-login-as">
      <span>{text}</span>
      <Button size="sm" variant="secondary" loading={busy} onClick={end}>
        {t('console.shell.loginAsEnd')}
      </Button>
    </div>
  );
}

export interface ImpersonationBannerProps {
  /** The sign-out call that End of a Log in as session runs. */
  signOut?: (() => Promise<void>) | null;
  /** Runs after End. Default: `window.close()`. */
  close?: () => void;
}

/**
 * A banner over every page while the operator acts as another user, with a button that ends it.
 * In a Log in as session of a console kind (`me.loginAs`), it names the organisation and the operator.
 */
export function ImpersonationBanner({ signOut = null, close = closeWindow }: ImpersonationBannerProps = {}): ReactNode {
  const { client, me, t, toasts, refreshMe } = useConsole();
  const [busy, setBusy] = useState(false);
  if (me.loginAs !== undefined) return <LoginAsBanner loginAs={me.loginAs} signOut={signOut} close={close} />;
  if (me.actor.impersonatorId === null) return null;
  const canStop = me.modules.includes('auth');
  const stop = (): void => {
    setBusy(true);
    client.post('/impersonate/stop').then(
      () => {
        setBusy(false);
        refreshMe();
        refreshAll();
      },
      (err: unknown) => {
        setBusy(false);
        toasts.push({ message: t('console.write.failed', { message: errorText(err) }), tone: 'error' });
      },
    );
  };
  return (
    <div className="lw-console-banner lw-console-impersonation" role="alert" data-testid="console-impersonation">
      <span>{t('console.shell.impersonating', { user: me.actor.userId, operator: me.actor.impersonatorId })}</span>
      {canStop ? (
        <Button size="sm" variant="secondary" loading={busy} onClick={stop}>
          {t('console.shell.impersonationStop')}
        </Button>
      ) : null}
    </div>
  );
}

interface BoundaryProps {
  children: ReactNode;
  /** What shows instead of the children after a throw. */
  fallback: (error: Error, reset: () => void) => ReactNode;
}

/** Catches a throw of the page under it, so the shell stays. The parent gives it a `key` per path. */
class PageBoundary extends Component<BoundaryProps, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override render(): ReactNode {
    if (this.state.error) return this.props.fallback(this.state.error, () => this.setState({ error: null }));
    return this.props.children;
  }
}

/** The screen of a page that threw. A missing lazy chunk after a deploy reloads the tab once instead. */
function CrashScreen({ error, reset, staleBundle }: { error: Error; reset: () => void; staleBundle: StaleBundleReload | null }): ReactNode {
  const { t } = useConsole();
  const [reloading] = useState(() => staleBundle !== null && isStaleChunk(error) && staleBundle.reload());
  if (reloading) {
    return (
      <div className="lw-console-empty" role="status" data-testid="console-reloading">
        <p>{t('console.shell.reloading')}</p>
      </div>
    );
  }
  return (
    <div className="lw-console-screen-card lw-console-screen-message lw-console-crash" role="alert" data-testid="console-crash">
      <span className="lw-console-screen-icon" aria-hidden="true">
        <Icon name="triangle-alert" size={24} />
      </span>
      <h2 className="lw-console-screen-title">{t('console.screen.crash')}</h2>
      <p className="lw-console-screen-text">{t('console.shell.crash')}</p>
      <pre className="lw-console-crash-message">{error.message}</pre>
      <div className="lw-console-screen-actions">
        <Button size="sm" variant="secondary" onClick={reset}>
          {t('console.shell.retry')}
        </Button>
        <Link to="/">{t('console.shell.home')}</Link>
      </div>
    </div>
  );
}

export function NotFound(): ReactNode {
  const { t } = useConsole();
  return (
    <div className="lw-console-empty" data-testid="console-not-found">
      <p>{t('console.shell.notFound')}</p>
      <Link to="/">{t('console.shell.home')}</Link>
    </div>
  );
}

export interface ShellProps {
  table: RouteTable;
  brand?: ReactNode;
  /** Reloads the tab once when a lazy chunk of a page is gone. Null turns it off. */
  staleBundle?: StaleBundleReload | null;
  /** The call of the sign-out button in the sidebar footer. Absent or null: no button. */
  signOut?: (() => Promise<void>) | null;
}

/** The header trail: the sidebar group, the top entry, the lit entry, then the page title. Equal neighbours show once. */
function Crumbs({ labels }: { labels: readonly string[] }): ReactNode {
  const { t } = useConsole();
  const trail = crumbTrail(labels);
  const last = trail.length - 1;
  return (
    <nav className="lw-console-crumbs" aria-label={t('console.shell.breadcrumb')}>
      {trail.map((label, i) =>
        i === last ? (
          <span key={i} aria-current="page">
            {label}
          </span>
        ) : (
          <Fragment key={i}>
            <span>{label}</span>
            <Icon name="chevron-right" size={14} />
          </Fragment>
        ),
      )}
    </nav>
  );
}

/** The page title row: the title, the description and the slot of `PageActions`. No row without a title or actions. */
function TitleRow({ title, description, actions, setTarget }: { title: string; description: string; actions: boolean; setTarget: (el: HTMLElement | null) => void }): ReactNode {
  if (title === '' && !actions) return null;
  return (
    <SectionHead
      level={1}
      title={title}
      description={description === '' ? undefined : description}
      actions={actions ? <div ref={setTarget} className="lw-console-page-actions" /> : undefined}
      classes={{ title: 'lw-console-title' }}
      className="lw-console-title-row"
    />
  );
}

/** The pages of a top entry as tabs under the title. Each tab is a link, so the path of each page stays its own. */
function ParentTabs({ parent, active }: { parent: NavParent; active: NavItem | null }): ReactNode {
  const { t } = useConsole();
  return (
    <nav className="lw-console-parent-tabs" aria-label={t(parent.label)}>
      {parent.items.map((item) => (
        <Link key={item.href} to={item.href} className="lw-console-parent-tab" aria-current={item === active ? 'page' : undefined}>
          {t(item.label)}
        </Link>
      ))}
    </nav>
  );
}

/** The labels of the page: its title, its description, the breadcrumb and the top entry whose tabs it shows. */
function usePageLabels(table: RouteTable, route: ConsoleRoute | undefined, active: NavItem | null, head: PageHead | null): { title: string; description: string; crumbs: string[]; tabs: NavParent | null } {
  const { t } = useConsole();
  const meta = route?.meta;
  const own = meta ? t(meta.title ?? meta.nav?.label ?? '') : '';
  const tabs = tabParentOf(table, active, route?.path);
  const parent = navParentOf(table, active);
  const title = head?.title ?? (tabs !== null ? t(tabs.label) : own);
  const group = active?.group ?? meta?.nav?.group;
  const crumbs = [group ? t(`console.nav.group.${group}`) : '', parent ? t(parent.label) : '', active ? t(active.label) : '', tabs !== null ? '' : (head?.title ?? own)].filter(
    (crumb, i, all) => crumb === '' || all.indexOf(crumb) === i,
  );
  const description = head?.description ?? (meta?.description ? t(meta.description) : '');
  return { title, description, crumbs, tabs };
}

/** Closes the drawer on navigation and on Escape. */
function useDrawer(pathname: string): [boolean, (open: boolean | ((open: boolean) => boolean)) => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return [open, setOpen];
}

/** The head that a page set with `PageHeader`. A head belongs to its path, so a new path shows none. */
function usePageHead(pathname: string): [PageHead | null, (head: PageHead | null) => void] {
  const [state, setState] = useState<{ path: string; head: PageHead | null }>({ path: pathname, head: null });
  const setHead = useCallback((head: PageHead | null) => setState({ path: pathname, head }), [pathname]);
  return [state.path === pathname ? state.head : null, setHead];
}

/** The header bar: the menu button, the breadcrumb, the page counters, the header items and the tools. */
function HeaderBar({ crumbs, navOpen, onMenu, setCounters }: { crumbs: readonly string[]; navOpen: boolean; onMenu: () => void; setCounters: (el: HTMLElement | null) => void }): ReactNode {
  const { t } = useConsole();
  return (
    <header className="lw-console-header">
      <button type="button" className="lw-console-icon-button lw-console-menu" aria-label={t('console.shell.menu')} aria-controls={SIDEBAR_ID} aria-expanded={navOpen} onClick={onMenu}>
        <Icon name="menu" size={20} />
      </button>
      <Crumbs labels={crumbs} />
      <div className="lw-console-tools">
        <HeaderItems />
        <span ref={setCounters} className="lw-console-header-counters" />
        <LastUpdate />
        <TenantSwitcher />
        <button type="button" className="lw-console-icon-button" aria-label={t('console.shell.refresh')} title={t('console.shell.refresh')} onClick={refreshAll}>
          <Icon name="refresh-cw" />
        </button>
        <EnvironmentBadge />
        <ThemeSwitch />
      </div>
    </header>
  );
}

/**
 * The shell around the page of the current URL. A page that throws shows the crash screen in its
 * frame. Under 1024 px the sidebar is a drawer that the menu button of the header opens.
 */
export function Shell({ table, brand, staleBundle, signOut }: ShellProps): ReactNode {
  const { toasts } = useConsole();
  const location = useLocation();
  const { pathname } = location;
  const [navOpen, setNavOpen] = useDrawer(pathname);
  const [head, setHead] = usePageHead(pathname);
  const { rail, setRail } = useSidebarRail();
  const actions = usePageActionsSlot();
  const counters = usePageActionsSlot();
  const match = resolveRoute(table, pathname);
  const Page = match?.route.component;
  const active = useMemo(() => activeNavItem(location, table), [location, table]);
  const labels = usePageLabels(table, match?.route, active, head);
  const landing = pathname === '/' && match === null ? landingPath(table) : null;
  return (
    <div className="lw-console" data-nav={navOpen ? 'open' : 'closed'} data-rail={rail ? 'true' : undefined}>
      <Sidebar nav={table.nav} brand={brand} active={active} signOut={signOut ?? null} rail={rail} onRailChange={setRail} />
      <div className="lw-console-scrim" aria-hidden="true" onClick={() => setNavOpen(false)} />
      <div className="lw-console-main">
        <ImpersonationBanner signOut={signOut ?? null} />
        <ReleaseToast />
        <HeaderBar crumbs={labels.crumbs} navOpen={navOpen} onMenu={() => setNavOpen((open) => !open)} setCounters={counters.setTarget} />
        <main className="lw-console-page">
          <HeaderSlotContext.Provider value={counters.slot}>
            <PageHeadContext.Provider value={setHead}>
              <PageActionsContext.Provider value={actions.slot}>
                <TitleRow title={labels.title} description={labels.description} actions={actions.wanted} setTarget={actions.setTarget} />
                {labels.tabs !== null ? <ParentTabs parent={labels.tabs} active={active} /> : null}
                {Page && match ? (
                  <PageBoundary key={pathname} fallback={(error, reset) => <CrashScreen error={error} reset={reset} staleBundle={staleBundle ?? null} />}>
                    <RouteParams params={match.params}>
                      <Page />
                    </RouteParams>
                  </PageBoundary>
                ) : landing !== null ? (
                  <Landing to={landing} />
                ) : (
                  <NotFound />
                )}
              </PageActionsContext.Provider>
            </PageHeadContext.Provider>
          </HeaderSlotContext.Provider>
        </main>
      </div>
      <Toaster store={toasts} />
    </div>
  );
}
