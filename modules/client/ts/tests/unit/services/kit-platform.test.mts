import { describe, expect, it, vi } from 'vitest';
import { kitPlatform, webPlatform } from '../../../src/index.mts';
import { createTelegramPlatform, type TelegramWebApp } from '../../../src/services/telegram.mts';

const inset = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 0 });

/** A WebApp whose back button and events the test fires. */
function host() {
  const events = new Map<string, Set<() => void>>();
  let press: () => void = () => undefined;
  const selectionChanged = vi.fn();
  const webApp: TelegramWebApp = {
    initData: '',
    safeAreaInset: inset(10, 20),
    contentSafeAreaInset: inset(46, 0),
    BackButton: { show: vi.fn(), hide: vi.fn(), onClick: (fn) => void (press = fn), offClick: () => void (press = () => undefined) },
    HapticFeedback: { impactOccurred: vi.fn(), notificationOccurred: vi.fn(), selectionChanged },
    onEvent: (event, fn) => void events.set(event, (events.get(event) ?? new Set()).add(fn)),
    offEvent: (event, fn) => void events.get(event)?.delete(fn),
  };
  return { webApp, selectionChanged, back: () => press(), fire: (event: string) => events.get(event)?.forEach((fn) => fn()) };
}

describe('kitPlatform', () => {
  it('gives one object for one platform', () => {
    expect(kitPlatform(webPlatform)).toBe(kitPlatform(webPlatform));
  });

  it('adds the header of the host to the insets of the device', () => {
    const { webApp } = host();
    expect(kitPlatform(createTelegramPlatform(webApp)).insets()).toEqual(inset(56, 20));
    expect(kitPlatform(webPlatform).insets()).toEqual(inset(0, 0));
  });

  it('tells the kit about both inset events until it stops', () => {
    const { webApp, fire } = host();
    const listener = vi.fn();
    const stop = kitPlatform(createTelegramPlatform(webApp)).onInsets?.(listener);
    fire('safeAreaChanged');
    fire('contentSafeAreaChanged');
    expect(listener).toHaveBeenCalledTimes(2);
    stop?.();
    fire('safeAreaChanged');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('hands haptics to the host, and its back button to the newest handler', () => {
    const { webApp, selectionChanged, back } = host();
    const kit = kitPlatform(createTelegramPlatform(webApp));
    kit.haptic('selection');
    expect(selectionChanged).toHaveBeenCalledOnce();
    const calls: string[] = [];
    kit.onBack(() => calls.push('page'));
    const drop = kit.onBack(() => calls.push('sheet'));
    back();
    drop();
    back();
    expect(calls).toEqual(['sheet', 'page']);
  });
});
