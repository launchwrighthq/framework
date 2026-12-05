// The Telegram adapter on a fake window.Telegram.WebApp, the theme script, and the launch params.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createTelegramPlatform,
  detectPlatform,
  isDarkColor,
  parseInitData,
  platform,
  readLaunchParams,
  resetPlatform,
  telegramThemeScript,
} from '../../../src/index.mts';
import { fakeWebApp } from '../../support/telegram.mts';

function resetDocument(): void {
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('style');
  sessionStorage.clear();
  history.replaceState(null, '', '/');
  delete (window as { Telegram?: unknown }).Telegram;
}

beforeEach(resetDocument);
afterEach(() => {
  resetDocument();
  resetPlatform();
});

describe('createTelegramPlatform', () => {
  it('maps haptics to impact, notification and selection feedback', () => {
    const web = fakeWebApp();
    const p = createTelegramPlatform(web);
    p.haptic('heavy');
    p.haptic('success');
    p.haptic('selection');
    expect(web.HapticFeedback.impactOccurred).toHaveBeenCalledWith('heavy');
    expect(web.HapticFeedback.notificationOccurred).toHaveBeenCalledWith('success');
    expect(web.HapticFeedback.selectionChanged).toHaveBeenCalledTimes(1);
  });

  it('shows the back button while a handler is registered, and the last handler wins', () => {
    const web = fakeWebApp();
    const p = createTelegramPlatform(web);
    const calls: string[] = [];
    const offA = p.onBack(() => calls.push('a'));
    const offB = p.onBack(() => calls.push('b'));
    expect(web.BackButton.show).toHaveBeenCalledTimes(1);
    const dispatch = web.BackButton.onClick.mock.calls[0]?.[0] as () => void;
    dispatch();
    offB();
    dispatch();
    expect(calls).toEqual(['b', 'a']);
    expect(web.BackButton.hide).not.toHaveBeenCalled();
    offA();
    expect(web.BackButton.hide).toHaveBeenCalledTimes(1);
    expect(web.BackButton.offClick).toHaveBeenCalledWith(dispatch);
  });

  it('opens t.me links inside Telegram and other links outside, and shares through t.me', () => {
    const web = fakeWebApp();
    const p = createTelegramPlatform(web);
    p.openLink('https://t.me/somebot');
    p.openLink('https://example.com/a');
    expect(web.openTelegramLink).toHaveBeenCalledWith('https://t.me/somebot');
    expect(web.openLink).toHaveBeenCalledWith('https://example.com/a');
    expect(p.share('https://example.com/x', 'Look')).toBe(true);
    expect(web.openTelegramLink).toHaveBeenLastCalledWith('https://t.me/share/url?url=https%3A%2F%2Fexample.com%2Fx&text=Look');
  });

  it('gives the launch user without host ids, the insets and the host theme', () => {
    const p = createTelegramPlatform(fakeWebApp());
    expect(p.launchUser()).toEqual({ firstName: 'Ada', lastName: 'L', username: 'ada', languageCode: 'en' });
    expect(p.safeAreaInset()).toEqual({ top: 10, bottom: 20, left: 0, right: 0 });
    expect(p.hostDark()).toBe(true);
    expect(p.isHost()).toBe(true);
    expect(createTelegramPlatform(fakeWebApp({ colorScheme: undefined })).hostDark()).toBeUndefined();
  });

  it('syncs the theme and the chrome colours, and follows themeChanged', () => {
    const web = fakeWebApp();
    const p = createTelegramPlatform(web);
    const chrome = { light: { header: '#ffffff', background: '#f0f0f0' }, dark: { header: '#111111', background: '#000000' } };
    const off = p.syncTheme({ chrome });
    const root = document.documentElement;
    expect(root.getAttribute('data-theme')).toBe('dark');
    expect(root.style.getPropertyValue('--tg-theme-bg-color')).toBe('#101010');
    expect(root.style.backgroundColor).toBe('rgb(16, 16, 16)');
    expect(web.setHeaderColor).toHaveBeenLastCalledWith('#111111');
    web.colorScheme = 'light';
    web.themeParams = { bg_color: '#ffffff' };
    web.emit('themeChanged');
    expect(root.getAttribute('data-theme')).toBe('light');
    expect(web.setBackgroundColor).toHaveBeenLastCalledWith('#f0f0f0');
    off();
    web.colorScheme = 'dark';
    web.emit('themeChanged');
    expect(root.getAttribute('data-theme')).toBe('light');
  });
});

describe('telegramThemeScript', () => {
  const run = (): void => new Function(telegramThemeScript())();

  it('sets the theme from the launch hash before the SDK runs, and keeps a copy for a reload', () => {
    location.hash = `tgWebAppData=x&tgWebAppThemeParams=${encodeURIComponent(JSON.stringify({ bg_color: '#17212b', text_color: '#f5f5f5' }))}`;
    run();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.style.getPropertyValue('--tg-theme-text-color')).toBe('#f5f5f5');
    // jsdom serialises a hex colour as rgb().
    expect(document.documentElement.style.backgroundColor).toBe('rgb(23, 33, 43)');
    expect(document.documentElement.style.color).toBe('rgb(245, 245, 245)');
    // A reload whose hash lost the params uses the stored copy.
    resetDocument();
    sessionStorage.setItem('lw.tg.theme', JSON.stringify({ bg_color: '#fdfdfd' }));
    run();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('prefers window.Telegram.WebApp when the SDK ran first, and does nothing outside Telegram', () => {
    run();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    (window as { Telegram?: unknown }).Telegram = { WebApp: { colorScheme: 'light', themeParams: { bg_color: '#000000' } } };
    run();
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });
});

describe('launch params', () => {
  it('reads initData and the other params from the hash', () => {
    const hash = `#tgWebAppData=${encodeURIComponent('auth_date=1700000000&start_param=ref1&hash=h')}&tgWebAppVersion=8.0&tgWebAppPlatform=ios&tgWebAppStartParam=ref1`;
    const params = readLaunchParams(hash);
    expect(params).toEqual({ initData: 'auth_date=1700000000&start_param=ref1&hash=h', version: '8.0', platform: 'ios', startParam: 'ref1' });
    expect(parseInitData(params.initData ?? '')).toEqual({ authDate: 1700000000, startParam: 'ref1' });
    location.hash = hash;
    expect(readLaunchParams().initData).toBe(params.initData);
  });

  it('detects the web, Telegram and PWA hosts', () => {
    expect(detectPlatform(window)).toBe('web');
    location.hash = 'tgWebAppData=a';
    expect(detectPlatform(window)).toBe('telegram');
    expect(detectPlatform({ matchMedia: () => ({ matches: true }) })).toBe('pwa');
    expect(platform().name).toBe('web');
  });

  it('tells a dark colour from a light one', () => {
    expect(isDarkColor('#17212b')).toBe(true);
    expect(isDarkColor('#ffffff')).toBe(false);
  });
});
