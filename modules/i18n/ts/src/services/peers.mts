// The optional peer `http` of i18n. It loads through `optionalPeer` with a variable specifier, and
// the interfaces list only the members that the i18n provider reads, so a project without `http`
// type-checks the i18n sources. `tests/unit/services/peers.test.mts` assigns the real module.
import { optionalPeer, type Token } from '@launchwrighthq/kernel';

const HTTP_PEER = '@launchwrighthq/http';

/** The locale resolver of the routes, in the shape of `LocaleResolver` of `http`. */
export interface PeerLocaleResolver {
  resolve(req: Request): string;
  readonly supported: readonly string[];
  segment(locale: string): string;
}

/** The members of `@launchwrighthq/http` that i18n reads. */
export interface HttpPeer {
  readonly LOCALE_RESOLVER: Token<PeerLocaleResolver>;
  /** The resolver that `http` binds when a project binds none. */
  readonly defaultLocaleResolver: PeerLocaleResolver;
}

/** `@launchwrighthq/http`, or undefined when it is not installed. */
export function httpPeer(): Promise<HttpPeer | undefined> {
  return optionalPeer<HttpPeer>(HTTP_PEER, () => import(/* @vite-ignore */ HTTP_PEER));
}
