// The app's URLs: `/lab/` is the home, `/lab/<slug>/` an experiment, `/lab/kit/` the Kit section,
// and the query string keeps the choices of the view, so a link opens the same view.

export const LAB_BASE = '/lab/';

/** The first path segments under `/lab/` that the server owns. */
const SERVER_PATHS = new Set(['api', 'files', 'cell', 'apps', 'sdk.js', 'kit']);
const SEGMENT_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function slugOfPath(pathname: string): string | null {
  if (!pathname.startsWith(LAB_BASE)) return null;
  const first = pathname.slice(LAB_BASE.length).split('/')[0] ?? '';
  return SEGMENT_RE.test(first) && !SERVER_PATHS.has(first) ? first : null;
}

export type QueryPatch = Record<string, string | null>;

/** The query of `search` with `patch` over it. A null or empty value removes the key. */
export function patchQuery(search: string, patch: QueryPatch): URLSearchParams {
  const query = new URLSearchParams(search);
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === '') query.delete(key);
    else query.set(key, value);
  }
  return query;
}

export function labHref(slug: string | null, query?: URLSearchParams): string {
  const path = slug ? `${LAB_BASE}${slug}/` : LAB_BASE;
  const search = query?.toString() ?? '';
  return search ? `${path}?${search}` : path;
}

/** A list value in the query: names joined by commas. */
export function listParam(query: URLSearchParams, key: string): string[] | null {
  const value = query.get(key);
  if (value === null) return null;
  return value.split(',').filter((part) => part !== '');
}
