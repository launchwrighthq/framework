// The route load: a page that suspends, such as a `lazy` page, shows the loader ring and a
// status line centred in the content area after the grace, in place of a blank page.
import { type ComponentType, type ReactNode, Suspense } from 'react';
import { useConsole } from './context.tsx';
import { useLoaderGrace } from './loader-grace.mts';
import type { PageEntry } from './page.mts';
import './css/screen.css';

export function RouteLoading({ label }: { label: string }): ReactNode {
  const waiting = useLoaderGrace();
  return (
    <div className="lw-console-route-loading" role="status" data-testid="console-route-loading" data-wait={waiting ? 'true' : undefined}>
      {/* The busy mark sits on the ring, because a screen reader may hold back the text of a busy status. */}
      <span className="lw-console-loader-ring" aria-hidden="true" aria-busy="true" />
      <p className="lw-console-loader-text">{label}</p>
    </div>
  );
}

// One wrapper per page component, so a new route table of the next `me` read keeps each page mounted.
const wrapped = new WeakMap<ComponentType, ComponentType>();

function suspendedPage(Page: ComponentType): ComponentType {
  const known = wrapped.get(Page);
  if (known !== undefined) return known;
  function SuspendedPage(): ReactNode {
    const { t } = useConsole();
    return (
      <Suspense fallback={<RouteLoading label={t('console.route.loading')} />}>
        <Page />
      </Suspense>
    );
  }
  wrapped.set(Page, SuspendedPage);
  return SuspendedPage;
}

/** The pages with each component inside a Suspense boundary whose fallback is `RouteLoading`. */
export function withRouteLoading(pages: readonly PageEntry[]): PageEntry[] {
  return pages.map((entry) => ({ ...entry, page: { ...entry.page, default: suspendedPage(entry.page.default) } }));
}
