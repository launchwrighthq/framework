// The bridge from the Platform seam to the kit of `@launchwrighthq/ui`, which imports no host code.
import type { KitInsets, KitPlatform } from '@launchwrighthq/ui';
import { NO_INSETS, type Platform } from './platform.mts';

const adapters = new WeakMap<Platform, KitPlatform>();

/** The device insets plus the bars of the host. */
function covered(p: Platform): KitInsets {
  const device = p.safeAreaInset();
  const host = p.hostInset?.() ?? NO_INSETS;
  return { top: device.top + host.top, right: device.right + host.right, bottom: device.bottom + host.bottom, left: device.left + host.left };
}

/**
 * The `platform` of a `KitProvider`: `<KitProvider platform={kitPlatform(platform())}>`. The kit
 * then fires the haptics of the host, keeps its bars free, and closes the top overlay on its back
 * button. One platform gives one object, so a render can call it.
 */
export function kitPlatform(p: Platform): KitPlatform {
  const known = adapters.get(p);
  if (known !== undefined) return known;
  const adapter: KitPlatform = {
    haptic: (kind) => p.haptic(kind),
    insets: () => covered(p),
    onBack: (handler) => p.onBack(handler),
    onInsets: (listener) => p.onInsets?.(listener) ?? (() => undefined),
  };
  adapters.set(p, adapter);
  return adapter;
}
