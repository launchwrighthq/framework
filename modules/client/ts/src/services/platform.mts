// The Platform seam: the host that the client runs in. Shared code asks the
// seam, never `window.Telegram` or a native module. Adapters: `web` (here), `telegram`, `pwa`, and
// the `native` slot for a React Native app. An adapter declares its traits (`native`, `surface`,
// `bearer`), so a new adapter needs no edit here.

/**
 * The name of a host: `web`, `telegram` and `pwa` here, `native` for a React Native adapter in the
 * app, or the name of another adapter. Shared code reads the members of `Platform`, never the name.
 */
export type PlatformName = string;

/** A haptic. Impact styles and notification types are one list. */
export type HapticKind = 'light' | 'medium' | 'heavy' | 'rigid' | 'soft' | 'success' | 'warning' | 'error' | 'selection';

/** Screen insets in CSS pixels. */
export interface SafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** The public profile of the user that launched the app, without host ids. */
export interface LaunchUser {
  firstName?: string;
  lastName?: string;
  username?: string;
  photoUrl?: string;
  languageCode?: string;
}

export interface Platform {
  readonly name: PlatformName;
  /**
   * True for a native app host. It keeps the session token in the secure store of the app, and
   * `createApiClient` names its `os` in `x-lw-client`.
   */
  readonly native?: boolean;
  /** The OS of a native host. */
  readonly os?: 'ios' | 'android';
  /** The surface that `auth` records for a sign-in on this host. Default: the `os` of a native host (else `ios`), else `browser`. */
  readonly surface?: string;
  /** True when the host keeps the session as a bearer token, not as a cookie. Default: `native`. */
  readonly bearer?: boolean;
  /** True when host chrome surrounds the app (Telegram), false in a browser tab. */
  isHost(): boolean;
  /** The theme of the host. Undefined when the host has none: the app then follows the OS. */
  hostDark(): boolean | undefined;
  /** Fires a haptic. Nothing where the host has none. */
  haptic(kind: HapticKind): void;
  /**
   * Shows the host back button while `handler` is registered. Returns the unregister. The last
   * handler wins. Where the host has no back button, nothing shows and the return is a no-op.
   */
  onBack(handler: () => void): () => void;
  /** Opens a URL outside the app. */
  openLink(url: string): void;
  /** Hands a URL to the host share sheet. False when the host has none. */
  share(url: string, text?: string): boolean;
  /** The device insets (notch, home indicator). */
  safeAreaInset(): SafeAreaInsets;
  /** The part that the bars of the host cover inside the safe area. Absent: the host has no such bar. */
  hostInset?(): SafeAreaInsets;
  /** Calls `listener` after `safeAreaInset()` or `hostInset()` changed. Returns the stop call. */
  onInsets?(listener: () => void): () => void;
  /** The launching user of the host, or null. */
  launchUser(): LaunchUser | null;
  /** True when a document reload keeps the user signed in. */
  survivesReload(): boolean;
}

export const NO_INSETS: SafeAreaInsets = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });

/** A plain browser tab: no host chrome, cookies for auth, a new tab for links. */
export const webPlatform: Platform = Object.freeze({
  name: 'web',
  isHost: () => false,
  hostDark: () => undefined,
  haptic: () => undefined,
  onBack: () => () => undefined,
  openLink: (url: string) => {
    if (typeof window === 'undefined') return;
    const opened = window.open(url, '_blank');
    if (opened !== null) opened.opener = null;
  },
  share: () => false,
  safeAreaInset: () => NO_INSETS,
  launchUser: () => null,
  survivesReload: () => true,
});

// A Symbol.for slot, so two copies of this module (two bundle ids) share one platform.
const SLOT = Symbol.for('launchwright.platform');

function slot(): Record<symbol, Platform | undefined> {
  return globalThis as unknown as Record<symbol, Platform | undefined>;
}

/** Sets the platform of the app. The client entry calls it once, before the first render. */
export function setPlatform(p: Platform): void {
  slot()[SLOT] = p;
}

/** The platform of the app. `webPlatform` when none is set. */
export function platform(): Platform {
  return slot()[SLOT] ?? webPlatform;
}

/** Drops back to `webPlatform`. For tests. */
export function resetPlatform(): void {
  slot()[SLOT] = undefined;
}

interface HostWindow {
  Telegram?: { WebApp?: { initData?: string } };
  location?: { hash?: string };
  matchMedia?: (query: string) => { matches: boolean };
  navigator?: { standalone?: boolean };
}

/** True when the app runs as an installed PWA (display mode `standalone`, or iOS `navigator.standalone`). */
export function isStandalone(win: unknown = globalThis): boolean {
  const w = win as HostWindow;
  return w.matchMedia?.('(display-mode: standalone)').matches === true || w.navigator?.standalone === true;
}

/** The host of the page: `telegram` when Telegram launched it, `pwa` when installed, else `web`. */
export function detectPlatform(win: unknown = globalThis): PlatformName {
  const w = win as HostWindow;
  const initData = w.Telegram?.WebApp?.initData;
  if ((initData !== undefined && initData !== '') || (w.location?.hash ?? '').includes('tgWebAppData=')) return 'telegram';
  if (isStandalone(w)) return 'pwa';
  return 'web';
}
