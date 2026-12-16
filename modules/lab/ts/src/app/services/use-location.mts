import { useCallback, useEffect, useMemo, useState } from 'react';
import { type KitLocation, kitHref, parseKitLocation } from '../../services/kit-protocol.mts';
import { labHref, patchQuery, type QueryPatch, slugOfPath } from './location.mts';

export interface LabLocation {
  slug: string | null;
  query: URLSearchParams;
  /** Opens an experiment, or the home for null, as a new history entry. */
  go(slug: string | null, query?: URLSearchParams): void;
  /** Changes the query of the current view in place. */
  setQuery(patch: QueryPatch): void;
  /** The Kit view of the URL, or undefined outside `/lab/kit/`. */
  kit: KitLocation | undefined;
  /** Opens a Kit view. `replace` changes the current history entry, for a props edit. */
  goKit(loc: Partial<KitLocation>, opts?: { replace?: boolean }): void;
}

export function useLabLocation(win: Window): LabLocation {
  const [href, setHref] = useState(win.location.href);

  useEffect(() => {
    const onPop = (): void => setHref(win.location.href);
    win.addEventListener('popstate', onPop);
    return () => win.removeEventListener('popstate', onPop);
  }, [win]);

  const go = useCallback(
    (slug: string | null, query?: URLSearchParams) => {
      win.history.pushState(null, '', labHref(slug, query));
      setHref(win.location.href);
    },
    [win],
  );
  const goKit = useCallback(
    (loc: Partial<KitLocation>, opts: { replace?: boolean } = {}) => {
      if (opts.replace === true) win.history.replaceState(null, '', kitHref(loc));
      else win.history.pushState(null, '', kitHref(loc));
      setHref(win.location.href);
    },
    [win],
  );
  const setQuery = useCallback(
    (patch: QueryPatch) => {
      const query = patchQuery(win.location.search, patch);
      win.history.replaceState(null, '', labHref(slugOfPath(win.location.pathname), query));
      setHref(win.location.href);
    },
    [win],
  );

  return useMemo(() => {
    const url = new URL(href);
    return { slug: slugOfPath(url.pathname), query: url.searchParams, go, setQuery, kit: parseKitLocation(url.pathname, url.search), goKit };
  }, [href, go, setQuery, goKit]);
}
