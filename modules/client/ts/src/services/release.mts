// The release signal: the bundle knows its release from the build preset,
// the server names its release in `x-lw-release`, and the new-version notice shows once per
// release in a browser session.
import { DEV_RELEASE } from '@launchwrighthq/kernel/stamp';
import { bundleStamp } from './bundle-stamp.mts';
import { PAYLOAD_ID, readPayload } from './document.mts';
import { createStore, type Store } from './store.mts';

/** The response header that names the release of the server. The `http` module sets it on every answer. */
export const RELEASE_HEADER = 'x-lw-release';

/** The `sessionStorage` key that holds the last release that the notice showed for. */
export const NOTIFIED_KEY = 'lw.release.notified';

type NoticeStorage = Pick<Storage, 'getItem' | 'setItem'>;

export interface ReleaseState {
  /** The release of the running bundle. */
  readonly build: string;
  /** The release that the server named last, when it differs from `build`. */
  readonly latest?: string;
  /** True once the server named another release. A rollback counts too. It stays true. */
  readonly outdated: boolean;
  /** True while the notice shows: the first time this browser session sees `latest`. */
  readonly notice: boolean;
}

export interface ReleaseWatchOptions {
  /** Where the watch keeps the last notified release. Default `sessionStorage`. Null keeps nothing. */
  storage?: NoticeStorage | null;
}

/** Compares the release of each server answer with the release of the running bundle. */
export interface ReleaseWatch extends Store<ReleaseState> {
  /** Gives the watch the value of one `x-lw-release` header. Null or empty is no signal. */
  observe(release: string | null | undefined): void;
  /** Reads the header of an API answer or a document answer. */
  observeResponse(res: Response): void;
  /** Reads the server release of the page payload of a document. A document with no payload gives no signal. */
  observeDocument(doc?: Document): void;
  /** Hides the notice until the server names another release. */
  dismiss(): void;
}

/** The English labels of `NewVersionNotice`. */
export const NOTICE_TEXT = Object.freeze({ text: 'A new version is out.', reload: 'Reload', dismiss: 'Later' });

/** The props of `NewVersionNotice` in the Solid and React adapters. */
export interface NewVersionNoticeProps {
  watch: ReleaseWatch;
  /** The notice text. Default `NOTICE_TEXT.text`. */
  text?: string;
  reloadLabel?: string;
  dismissLabel?: string;
  /** What the reload button does. Default: reload the page. */
  onReload?: () => void;
}

function sessionStore(): NoticeStorage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch (err) {
    // A sandboxed frame throws SecurityError on access: the notice then shows once per page.
    if (err instanceof DOMException) return null;
    throw err;
  }
}

/**
 * The release watch of the running bundle. The bundle release comes from the build preset. A
 * bundle with release `dev` (a dev server) never becomes outdated. The adapters give
 * `useNewVersion(watch)` and `NewVersionNotice`.
 */
export function createReleaseWatch(opts: ReleaseWatchOptions = {}): ReleaseWatch {
  const build = bundleStamp().release;
  const storage = opts.storage === undefined ? sessionStore() : opts.storage;
  const store = createStore<ReleaseState>({ build, outdated: false, notice: false });
  const notified = (): string | null => {
    try {
      return storage?.getItem(NOTIFIED_KEY) ?? null;
    } catch (err) {
      if (err instanceof DOMException) return null;
      throw err;
    }
  };
  const remember = (release: string): void => {
    try {
      storage?.setItem(NOTIFIED_KEY, release);
    } catch (err) {
      // A private window refuses the write. The notice still shows once for this page.
      if (!(err instanceof DOMException)) throw err;
    }
  };
  const observe = (release: string | null | undefined): void => {
    if (build === DEV_RELEASE || release === null || release === undefined || release === '') return;
    const state = store.get();
    if (release === build || release === state.latest) return;
    const notice = notified() !== release;
    if (notice) remember(release);
    store.set({ build, latest: release, outdated: true, notice });
  };
  return {
    get: store.get,
    subscribe: store.subscribe,
    observe,
    observeResponse: (res) => observe(res.headers.get(RELEASE_HEADER)),
    observeDocument(doc = document) {
      if (doc.getElementById(PAYLOAD_ID) === null) return;
      observe(readPayload(doc).settings?.release);
    },
    dismiss() {
      const state = store.get();
      if (state.notice) store.set({ ...state, notice: false });
    },
  };
}
