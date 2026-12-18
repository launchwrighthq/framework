// The screens of the app by page name and path, and the links between them under the base path
// of the build. A demo build of the `client` example matches the same paths.
import type { ClientRoute } from '@launchwrighthq/client';

export type ScreenName = 'home' | 'browse' | 'story' | 'library' | 'ranking' | 'plans' | 'rewards' | 'profile' | 'auth/sign-in';

const PATHS: Record<ScreenName, string> = {
  home: '/',
  browse: '/browse',
  story: '/story',
  library: '/library',
  ranking: '/ranking',
  plans: '/plans',
  rewards: '/rewards',
  profile: '/profile',
  'auth/sign-in': '/sign-in',
};

/** The page routes of the app, one locale and no locale segment. */
export const ROUTES: ClientRoute[] = Object.entries(PATHS).map(([page, path]) => ({ path, page, locales: 'none' }));

/** The URL of screen `name` under the base path, with `query` after it. */
export function href(name: ScreenName, query: Record<string, string> = {}): string {
  const base = import.meta.env.BASE_URL.replace(/\/+$/, '');
  const search = new URLSearchParams(query).toString();
  return `${base}${PATHS[name]}${search === '' ? '' : `?${search}`}`;
}

/** The screen of `pathname`, or undefined for a path of no screen. */
export function screenOf(pathname: string): ScreenName | undefined {
  const base = import.meta.env.BASE_URL.replace(/\/+$/, '');
  const path = pathname.startsWith(base) ? pathname.slice(base.length) || '/' : pathname;
  const clean = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return (Object.keys(PATHS) as ScreenName[]).find((name) => PATHS[name] === clean);
}
