// The guards of the Lab server, checked before any route: the `Host` header, the session token of
// a write, and hidden path segments.
import { safeEqual } from '@launchwrighthq/kernel';

/** The `Host` values of a server on `127.0.0.1:<port>`. Any other host gets 403: a DNS rebinding guard. */
export function ownHosts(port: number): string[] {
  return [`127.0.0.1:${port}`, `localhost:${port}`];
}

/** True when the request header `x-lab-token` holds the session token. */
export function tokenMatches(header: string | string[] | undefined, token: string): boolean {
  return typeof header === 'string' && safeEqual(header, token);
}

/** The dot folders that Vite serves from inside `node_modules`: its dependency cache and the pnpm store. */
const NODE_MODULES_DOT = new Set(['.vite', '.pnpm']);

/**
 * True when a path segment starts with a dot. In a Vite `/@fs/` URL, the part of the absolute path
 * that is one of `roots` is not checked, because a checkout may sit under a dot folder. A segment
 * `.vite` or `.pnpm` directly inside `node_modules` passes, because Vite serves its client and the
 * prebundled dependencies from there.
 */
export function hasHiddenSegment(pathname: string, roots: readonly string[]): boolean {
  let rest = pathname;
  const at = pathname.indexOf('/@fs/');
  if (at !== -1) {
    const absolute = pathname.slice(at + '/@fs'.length);
    const base = roots.find((r) => absolute === r || absolute.startsWith(`${r}/`));
    rest = base === undefined ? absolute : absolute.slice(base.length);
  }
  const segments = rest.split('/');
  return segments.some((segment, i) => segment.startsWith('.') && !(segments[i - 1] === 'node_modules' && NODE_MODULES_DOT.has(segment)));
}
