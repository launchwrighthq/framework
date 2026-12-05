// Path redirects of the console. `consoleRedirects({ from: to })` gives
// one page entry per old path. The entry replaces the history entry with the new path, so an old
// bookmark opens the moved page and the Back button skips the old path.
import { type ReactNode, useEffect } from 'react';
import { consolePage, type PageEntry } from './page.mts';
import { matchPath, useLocation, useNavigate, useParams } from './router.tsx';
import { fillPath } from './page-sections.tsx';

const PARAM = /:([a-zA-Z][a-zA-Z0-9]*)/g;

function paramsOf(path: string): string[] {
  return [...path.matchAll(PARAM)].map((m) => m[1] as string);
}

/**
 * The target of a redirect: `to` with the params of the old path filled in. The query of the old
 * URL stays, and a key that `to` sets wins.
 */
export function redirectTarget(to: string, params: Readonly<Record<string, string>>, search: string): string {
  const at = to.indexOf('?');
  const path = fillPath(at < 0 ? to : to.slice(0, at), params);
  const query = new URLSearchParams(search);
  for (const [key, value] of new URLSearchParams(at < 0 ? '' : to.slice(at + 1))) query.set(key, value);
  const text = query.toString();
  return text === '' ? path : `${path}?${text}`;
}

function checkRedirect(from: string, to: string, sources: ReadonlySet<string>): void {
  const path = to.split('?')[0] as string;
  if (!path.startsWith('/')) throw new Error(`Console redirect ${from}: the target "${to}" does not start with "/".`);
  if (path === from) throw new Error(`Console redirect ${from}: the target is the same path.`);
  const missing = paramsOf(path).filter((p) => !paramsOf(from).includes(p));
  if (missing.length > 0) throw new Error(`Console redirect ${from}: the target uses ${missing.map((p) => `:${p}`).join(', ')}, which the old path does not have.`);
  for (const source of sources) {
    if (matchPath(source, path) !== null) throw new Error(`Console redirect ${from}: the target ${path} is itself redirected by ${source}. Point it at the final path.`);
  }
}

function redirectPage(to: string): () => ReactNode {
  return function Redirect(): ReactNode {
    const params = useParams();
    const { search } = useLocation();
    const navigate = useNavigate();
    const target = redirectTarget(to, params, search);
    useEffect(() => {
      void navigate(target, { replace: true });
    }, [navigate, target]);
    return null;
  };
}

/**
 * One page entry per old path. An old path is a page path (`/groups/:id`); a target is a path with
 * the same or fewer params and an optional query (`/customers/groups/:id`, `/queue?workers=1`).
 * The entries need no leaf and no module: the target page checks its own leaf.
 */
export function consoleRedirects(map: Readonly<Record<string, string>>): PageEntry[] {
  const sources = new Set(Object.keys(map));
  return Object.entries(map).map(([from, to]) => {
    const meta = consolePage({ path: from, permission: null });
    checkRedirect(from, to, sources);
    return { page: { meta, default: redirectPage(to) } };
  });
}
