// The reader of the search console credentials: the default store of the `secrets` module. In a
// project without the module, the reader refuses each reference with the fix.
// The reader never logs a value, and its error names the reference only.
import { type Container, LaunchwrightError, optionalPeer, type Token } from '@launchwrighthq/kernel';
import { SEARCH_CONSOLE_AREA } from '../drivers/search-console/contract.mts';
import { importSecrets } from './seo-peer-imports.mjs';

/** The members of `@launchwrighthq/secrets` that audience reads. */
export interface SecretsPeer {
  readonly SECRETS: Token<{ driver(name?: string): { get(key: string): Promise<string | undefined> } }>;
}

/** The value of a secret reference, or undefined when the store has none. */
export type SecretReader = (ref: string) => Promise<string | undefined>;

/** The secret reader of `app`. The first read loads the peer. */
export function secretReader(app: Container): SecretReader {
  let loading: Promise<SecretsPeer | undefined> | undefined;
  return async (ref) => {
    loading ??= optionalPeer<SecretsPeer>('@launchwrighthq/secrets', importSecrets);
    const peer = await loading;
    if (peer === undefined || !app.has(peer.SECRETS)) {
      throw new LaunchwrightError(`${SEARCH_CONSOLE_AREA}.secret`, `The search console credential ${ref} needs the secrets module. Enable it, or remove audience.searchConsole.sites.`, {
        context: { secret: ref },
      });
    }
    return app.get(peer.SECRETS).driver().get(ref);
  };
}
