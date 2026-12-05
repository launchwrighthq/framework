// The error-to-toast hook of the API client: each refusal and network failure raises the matching
// toast preset of `ui`: one for a refusal, one for a network failure and one for a rate limit.
import type { ToastPresets } from '@launchwrighthq/ui';
import type { ClientApiError, ClientErrorKind } from './fetch.mts';

export interface ApiToastOptions {
  /**
   * The kinds that raise no toast, because a screen shows them itself. Default: `auth` (the
   * sign-in door), `invalid` (the form shows the field errors) and `not_found` (the page shows it).
   */
  silent?: readonly ClientErrorKind[];
  /** The sentence of an error code for the reader, in the reader's language. Undefined gives the general sentence. */
  sentence?: (err: ClientApiError) => string | undefined;
}

export interface ApiToastHooks {
  /** Pass as `onError` of `createApiClient`. */
  onError(err: ClientApiError): void;
  /** Pass as `onResponse` of `createApiClient`: any response clears the network toast. */
  onResponse(res: Response): void;
}

const SILENT: readonly ClientErrorKind[] = ['auth', 'invalid', 'not_found'];

/**
 * The hooks that turn API failures into toasts. A failure before a response or a timeout is the
 * persistent `network` toast, until the next response. A 429 is `rateLimited` with the wait of
 * `Retry-After`. Any other kind outside `silent` is `failed` with `sentence(err)`. The server
 * message never reaches the toast, so no internal text shows.
 */
export function apiToasts(presets: ToastPresets, opts: ApiToastOptions = {}): ApiToastHooks {
  const silent = new Set(opts.silent ?? SILENT);
  return {
    onError(err) {
      if (err.kind === 'network') {
        presets.network();
        return;
      }
      if (silent.has(err.kind)) return;
      if (err.kind === 'rate_limited') {
        presets.rateLimited(err.retryAfter);
        return;
      }
      presets.failed(opts.sentence?.(err));
    },
    onResponse() {
      presets.reachable();
    },
  };
}
