// Native and pinned clients: the `x-lw-client` header, the version order,
// and the `426 client.outdated` answer that asks for the update screen.
import { compareVersions } from '@launchwrighthq/kernel/text';
import { type BundleStamp, bundleStamp } from './bundle-stamp.mts';
import { toClientError } from './fetch.mts';
import { createStore, type Store } from './store.mts';

/** The request header of a native or CLI client: `<surface>/<version>/<release>`. */
export const CLIENT_HEADER = 'x-lw-client';

/** The surfaces that send `x-lw-client` and can have a minimum version. */
export const CLIENT_SURFACES = ['ios', 'android', 'cli'] as const;
export type ClientSurface = (typeof CLIENT_SURFACES)[number];

/** The error code of the answer to a client below the minimum version of its surface. */
export const OUTDATED_CODE = 'client.outdated';

/** True for `ios`, `android` and `cli`. */
export function isClientSurface(value: string): value is ClientSurface {
  return (CLIENT_SURFACES as readonly string[]).includes(value);
}

/** The `x-lw-client` value of a surface, for example `ios/1.4.0/1842-a1b2c3d`. */
export function clientHeaderValue(surface: ClientSurface, stamp: BundleStamp = bundleStamp()): string {
  return `${surface}/${stamp.version}/${stamp.release}`;
}

export { compareVersions };

/** True when `error` is the `426 client.outdated` answer: the app must update before it calls again. */
export function isOutdated(error: unknown): boolean {
  const e = toClientError(error);
  return e !== undefined && e.status === 426 && e.code === OUTDATED_CODE;
}

/** The minimum version in a `client.outdated` answer, or undefined for any other error. */
export function minVersionOf(error: unknown): string | undefined {
  if (!isOutdated(error)) return undefined;
  const min = (toClientError(error)?.body as { error?: { minVersion?: unknown } } | null)?.error?.minVersion;
  return typeof min === 'string' ? min : undefined;
}

export interface UpdateState {
  /** True once an answer said that this client is below the minimum version. It stays true. */
  readonly required: boolean;
  /** The minimum version that the server named. */
  readonly minVersion?: string;
}

/** The update screen state of an app. `createApiClient({ update })` gives it each call error. */
export interface UpdateGate extends Store<UpdateState> {
  /** Gives the gate one error. Only a `client.outdated` answer changes the state. */
  observe(error: unknown): void;
}

/** The update gate. The adapters give `useUpdateRequired(gate)` for the update screen. */
export function createUpdateGate(): UpdateGate {
  const store = createStore<UpdateState>({ required: false });
  return {
    get: store.get,
    subscribe: store.subscribe,
    observe(error) {
      if (!isOutdated(error)) return;
      const minVersion = minVersionOf(error);
      store.set({ required: true, ...(minVersion !== undefined ? { minVersion } : {}) });
    },
  };
}
