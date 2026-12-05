// The shell: sidebar from the route table, header with the breadcrumb, the header items, the
// tenant switcher, the environment badge, the refresh button, the theme switch and the sign-out
// button, the page title and the page in an error boundary, the toasts, and the impersonation and
// release banners.
import { Badge, type BadgeTone, Button, Select, Toaster } from '@launchwrighthq/ui/react';
import { Component, createContext, type ReactNode, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { bundleRelease } from './bundle-stamp.mts';
import { errorText } from './client.mts';
import { useConsole } from './context.tsx';
import { clearPollCache, refreshAll, usePoll } from './data.mts';
import { HeaderItems } from './header-items.tsx';
import { Icon } from './icons.tsx';
import { type NavGroup, resolveRoute, type RouteTable } from './route-table.mts';
import { Link, RouteParams, useLocation } from './router.tsx';
import { SignOutButton } from './sign-out.tsx';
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

/** The environment, then the version and the release id of the server stamp. */
export function EnvironmentBadge(): ReactNode {
  const { me } = useConsole();
  return (
    <span className="lw-console-environment">
      <Badge tone={environmentTone(me.environment)} data-environment={me.environment}>
        {me.environment}
      </Badge>
      <span className="lw-console-version" data-release={me.release}>
        {`${me.version} (${me.release})`}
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

/** A banner over every page while the operator acts as another user, with a button that ends it. */
export function ImpersonationBanner(): ReactNode {
  const { client, me, t, toasts, refreshMe } = useConsole();
  const [busy, setBusy] = useState(false);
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
        <Icon name="alert" size={24} />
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

/** The brand cell: a text brand gets a round mark with its first letter. */
function Brand({ brand }: { brand: ReactNode }): ReactNode {
  return (
    <div className="lw-console-brand">
      {typeof brand === 'string' && brand !== '' ? (
        <span className="lw-console-mark" aria-hidden="true">
          {brand.slice(0, 1).toUpperCase()}
        </span>
      ) : null}
      <span>{brand}</span>
    </div>
  );
}

export const SIDEBAR_ID = 'lw-console-sidebar';

export function Sidebar({ nav, brand }: { nav: readonly NavGroup[]; brand?: ReactNode }): ReactNode {
  const { t } = useConsole();
  const { pathname } = useLocation();
  return (
    <aside className="lw-console-sidebar" id={SIDEBAR_ID}>
      {brand ? <Brand brand={brand} /> : null}
      <nav className="lw-console-nav" aria-label={t('console.shell.navigation')}>
        {nav.map((g) => (
          <section key={g.group} aria-label={t(`console.nav.group.${g.group}`)}>
            <h2>{t(`console.nav.group.${g.group}`)}</h2>
            <ul>
              {g.items.map((item) => (
                <li key={item.path}>
                  <Link to={item.path} aria-current={pathname === item.path ? 'page' : undefined}>
                    <Icon name={item.icon} />
                    <span>{t(item.label)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </nav>
    </aside>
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
  /** The call of the sign-out button. Absent or null: no button. */
  signOut?: (() => Promise<void>) | null;
}

/** The header trail: the sidebar group of the page, then its title. */
function Crumbs({ group, title }: { group: string | undefined; title: string }): ReactNode {
  const { t } = useConsole();
  const groupLabel = group ? t(`console.nav.group.${group}`) : '';
  return (
    <nav className="lw-console-crumbs" aria-label={t('console.shell.breadcrumb')}>
      {groupLabel !== '' && groupLabel !== title ? (
        <>
          <span>{groupLabel}</span>
          <Icon name="chevron" size={14} />
        </>
      ) : null}
      <span aria-current="page">{title}</span>
    </nav>
  );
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

/**
 * The shell around the page of the current URL. A page that throws shows the crash screen in its
 * frame. Under 1024 px the sidebar is a drawer that the menu button of the header opens.
 */
export function Shell({ table, brand, staleBundle, signOut }: ShellProps): ReactNode {
  const { t, toasts } = useConsole();
  const { pathname } = useLocation();
  const [navOpen, setNavOpen] = useDrawer(pathname);
  const match = resolveRoute(table, pathname);
  const Page = match?.route.component;
  const meta = match?.route.meta;
  const title = meta ? t(meta.title ?? meta.nav?.label ?? '') : '';
  return (
    <div className="lw-console" data-nav={navOpen ? 'open' : 'closed'}>
      <Sidebar nav={table.nav} brand={brand} />
      <div className="lw-console-scrim" aria-hidden="true" onClick={() => setNavOpen(false)} />
      <div className="lw-console-main">
        <ImpersonationBanner />
        <ReleaseToast />
        <header className="lw-console-header">
          <button
            type="button"
            className="lw-console-icon-button lw-console-menu"
            aria-label={t('console.shell.menu')}
            aria-controls={SIDEBAR_ID}
            aria-expanded={navOpen}
            onClick={() => setNavOpen((open) => !open)}
          >
            <Icon name="menu" size={20} />
          </button>
          <Crumbs group={meta?.nav?.group} title={title} />
          <div className="lw-console-tools">
            <HeaderItems />
            <TenantSwitcher />
            <EnvironmentBadge />
            <button type="button" className="lw-console-icon-button" aria-label={t('console.shell.refresh')} title={t('console.shell.refresh')} onClick={refreshAll}>
              <Icon name="refresh" />
            </button>
            <ThemeSwitch />
            {signOut ? <SignOutButton signOut={signOut} /> : null}
          </div>
        </header>
        <main className="lw-console-page">
          {title ? <h1 className="lw-console-title">{title}</h1> : null}
          {Page && match ? (
            <PageBoundary key={pathname} fallback={(error, reset) => <CrashScreen error={error} reset={reset} staleBundle={staleBundle ?? null} />}>
              <RouteParams params={match.params}>
                <Page />
              </RouteParams>
            </PageBoundary>
          ) : (
            <NotFound />
          )}
        </main>
      </div>
      <Toaster store={toasts} />
    </div>
  );
}
