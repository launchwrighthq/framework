// The PWA install prompt and the install guide. The browser prompt (`beforeinstallprompt`) is held
// until a screen chooses the moment. iOS never fires it, so the guide gives the manual steps.
import { isStandalone } from './platform.mts';
import { createStore, type Store } from './store.mts';

/** Which install path a browser has. `desktop` gets no offer. */
export type InstallPlatform = 'ios-safari' | 'ios-chrome' | 'ios-other' | 'android' | 'desktop';

/** One step of the manual guide. The app gives the words and the picture of each step id. */
export type InstallStep =
  | 'ios-share-bar'
  | 'ios-more'
  | 'ios-share-menu'
  | 'ios-view-more'
  | 'ios-dots'
  | 'ios-add'
  | 'ios-confirm'
  | 'ios-confirm-webapp'
  | 'android-menu'
  | 'android-install';

/** From this iOS major, Safari puts Share behind the "More" menu. */
export const IOS_SAFARI_MODERN_FROM = 26;

/** The `localStorage` key that records an install that the browser reported. */
export const INSTALLED_KEY = 'lw.install.installed';

/** The browser facts that the guide reads. Tests pass their own. */
export interface InstallAgent {
  userAgent: string;
  /** True when the device has touch events. iPadOS reports a Mac user agent, so touch tells an iPad. */
  touch: boolean;
}

function browserAgent(): InstallAgent {
  const g = globalThis as { navigator?: { userAgent?: string }; document?: object };
  return { userAgent: g.navigator?.userAgent ?? '', touch: g.document !== undefined && 'ontouchend' in g.document };
}

/** True for an iPhone, an iPod or an iPad (a Mac user agent with touch). */
export function isIos(agent: InstallAgent = browserAgent()): boolean {
  return /iphone|ipad|ipod/i.test(agent.userAgent) || (/Macintosh/.test(agent.userAgent) && agent.touch);
}

/**
 * The iOS major version, or 0. iOS 26 freezes the `OS 18_7` token, while `Version/26.5` tracks the
 * real version, so the larger of the two wins.
 */
export function iosMajorVersion(agent: InstallAgent = browserAgent()): number {
  if (!isIos(agent)) return 0;
  const os = /OS (\d+)[_.]/.exec(agent.userAgent);
  const version = /Version\/(\d+)/.exec(agent.userAgent);
  return Math.max(os ? Number(os[1]) : 0, version ? Number(version[1]) : 0);
}

/** The install path of the browser. */
export function installPlatform(agent: InstallAgent = browserAgent()): InstallPlatform {
  if (isIos(agent)) {
    if (/crios/i.test(agent.userAgent)) return 'ios-chrome';
    return /fxios|edgios|opios|opt\//i.test(agent.userAgent) ? 'ios-other' : 'ios-safari';
  }
  if (/android/i.test(agent.userAgent)) return 'android';
  return 'desktop';
}

/** The manual steps of a platform, in order. Empty on desktop. */
export function installSteps(platform: InstallPlatform, iosMajor = 0): InstallStep[] {
  switch (platform) {
    case 'ios-safari':
      return iosMajor >= IOS_SAFARI_MODERN_FROM ? ['ios-more', 'ios-share-menu', 'ios-view-more', 'ios-add', 'ios-confirm-webapp'] : ['ios-share-bar', 'ios-add', 'ios-confirm'];
    case 'ios-chrome':
    case 'ios-other':
      return ['ios-dots', 'ios-share-menu', 'ios-add', 'ios-confirm'];
    case 'android':
      return ['android-menu', 'android-install'];
    case 'desktop':
      return [];
  }
}

/** The browser install event, which lib.dom does not type. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}

export interface InstallState {
  /** True while a browser prompt is held. */
  canPrompt: boolean;
  /** True once the browser reported an install, here or in an earlier visit. */
  installed: boolean;
  /** True when the page runs as the installed app. */
  standalone: boolean;
}

export interface InstallPrompt extends Store<InstallState> {
  /** Shows the held prompt. Gives `accepted` or `dismissed`, or null when no prompt is held. The prompt is spent either way. */
  prompt(): Promise<'accepted' | 'dismissed' | null>;
  /** True when an offer makes sense: a phone or tablet, not installed, not standalone, with a prompt or manual steps. */
  shouldOffer(): boolean;
  /** The manual guide of this browser. */
  guide(): { platform: InstallPlatform; steps: InstallStep[] };
}

/** The window parts of the prompt. Tests pass their own. */
export interface InstallEnv {
  addEventListener(type: 'beforeinstallprompt' | 'appinstalled', listener: (event: Event) => void): void;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  standalone: boolean;
  agent: InstallAgent;
}

function browserEnv(): InstallEnv {
  const w = globalThis as unknown as Window;
  return {
    addEventListener: (type, listener) => w.addEventListener(type, listener),
    ...(typeof localStorage === 'undefined' ? {} : { storage: localStorage }),
    standalone: isStandalone(w),
    agent: browserAgent(),
  };
}

/**
 * Holds `beforeinstallprompt` (and stops the browser banner), records `appinstalled` in
 * `localStorage`, and gives the guide. Call it once at boot.
 */
export function watchInstallPrompt(env: InstallEnv = browserEnv()): InstallPrompt {
  const readInstalled = (): boolean => {
    try {
      return env.storage?.getItem(INSTALLED_KEY) === '1';
    } catch (err) {
      if (err instanceof DOMException) return false;
      throw err;
    }
  };
  let held: InstallPromptEvent | undefined;
  const store = createStore<InstallState>({ canPrompt: false, installed: readInstalled(), standalone: env.standalone });
  env.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    held = event as InstallPromptEvent;
    store.set({ ...store.get(), canPrompt: true });
  });
  env.addEventListener('appinstalled', () => {
    held = undefined;
    try {
      env.storage?.setItem(INSTALLED_KEY, '1');
    } catch (err) {
      // A private window refuses the write; the offer comes back on the next visit.
      if (!(err instanceof DOMException)) throw err;
    }
    store.set({ ...store.get(), canPrompt: false, installed: true });
  });
  const platform = installPlatform(env.agent);
  return {
    get: store.get,
    subscribe: store.subscribe,
    async prompt() {
      const event = held;
      if (event === undefined) return null;
      held = undefined;
      store.set({ ...store.get(), canPrompt: false });
      await event.prompt();
      const { outcome } = await event.userChoice;
      return outcome === 'accepted' ? 'accepted' : 'dismissed';
    },
    shouldOffer() {
      const s = store.get();
      if (platform === 'desktop' || s.installed || s.standalone) return false;
      return s.canPrompt || installSteps(platform, iosMajorVersion(env.agent)).length > 0;
    },
    guide: () => ({ platform, steps: installSteps(platform, iosMajorVersion(env.agent)) }),
  };
}
