// The optional peer `http` of storage. The package and the routes file of submodule `http` load
// through variable specifiers, so `tsc` of a project without `http` reads neither. The interfaces
// list only the members that the storage provider calls. `tests/unit/services/peers.test.mts`
// assigns the real modules.
import { type App, optionalPeer, type Token } from '@launchwrighthq/kernel';

const HTTP_PEER = '@launchwrighthq/http';
/** `src/http/routes.mts`, which imports `http`. */
const ROUTES_FILE = '../http/routes.mts';

/** The part of a `ModuleRouteTable` of `http` that storage reads. */
export interface PeerRouteTable {
  readonly module: string;
}

/** The members of `@launchwrighthq/http` that the storage provider reads. */
export interface HttpPeer {
  readonly HTTP_MODULE_ROUTES: Token<PeerRouteTable[]>;
}

/** The members of the routes file of submodule `http` that the storage provider calls. */
export interface RoutesFile {
  storageRoutes(app: App): PeerRouteTable | undefined;
}

/** `@launchwrighthq/http`, or undefined when it is not installed. */
export function httpPeer(): Promise<HttpPeer | undefined> {
  return optionalPeer<HttpPeer>(HTTP_PEER, () => import(/* @vite-ignore */ HTTP_PEER));
}

/** The routes file of submodule `http`. Call it only when `http` is installed. */
export function routesFile(): Promise<RoutesFile> {
  return import(/* @vite-ignore */ ROUTES_FILE);
}
