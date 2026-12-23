// The host of the page, as the kit sees it: haptics, covered screen edges and the back button. The
// kit imports no host code. `kitPlatform()` of `@launchwrighthq/client` gives one, and a test passes its own.

export type KitHaptic = 'light' | 'medium' | 'heavy' | 'rigid' | 'soft' | 'success' | 'warning' | 'error' | 'selection';

/** The part of each screen edge that the device or the host covers, in px. */
export interface KitInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface KitPlatform {
  /** Fires a haptic. Nothing where the host has none. */
  haptic(kind: KitHaptic): void;
  insets(): KitInsets;
  /** Calls `handler` on the back button of the host, before the handlers from earlier calls. Returns the unregister call. */
  onBack(handler: () => void): () => void;
  /** Calls `listener` after `insets()` changed. Returns the stop call. */
  onInsets?(listener: () => void): () => void;
}

/**
 * Keeps `--lw-inset-top` and `--lw-inset-bottom` of `root` at the insets of `platform`, or at the
 * safe area of the browser when that is larger. The returned call puts the theme values back.
 */
export function writeInsets(platform: KitPlatform, root: HTMLElement): () => void {
  const write = (): void => {
    const insets = platform.insets();
    for (const side of ['top', 'bottom'] as const) {
      root.style.setProperty(`--lw-inset-${side}`, `max(env(safe-area-inset-${side}, 0px), ${insets[side]}px)`);
    }
  };
  write();
  const stop = platform.onInsets?.(write);
  return () => {
    stop?.();
    root.style.removeProperty('--lw-inset-top');
    root.style.removeProperty('--lw-inset-bottom');
  };
}
