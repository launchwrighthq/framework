// jsdom: the host of a demo build or a Lab frame from the query.
import { afterEach, describe, expect, it } from 'vitest';
import { fakeTelegramWebApp, platformFromQuery, platformQuery, TELEGRAM_THEMES } from '../../../../src/demo/services/platform.mts';
import type { TelegramPlatform, TelegramWebApp } from '../../../../src/index.mts';

afterEach(() => {
  delete (window as unknown as { Telegram?: unknown }).Telegram;
  document.documentElement.removeAttribute('data-theme');
});

describe('platformQuery', () => {
  it('reads the platform and the theme with web and light as defaults', () => {
    expect(platformQuery('?platform=telegram&theme=dark')).toEqual({ platform: 'telegram', theme: 'dark' });
    expect(platformQuery('')).toEqual({ platform: 'web', theme: 'light' });
    expect(platformQuery('?theme=blue')).toEqual({ platform: 'web', theme: 'light' });
  });
});

describe('platformFromQuery', () => {
  it('gives the web platform for web and for an unknown name', () => {
    expect(platformFromQuery({ platform: 'web', theme: 'light' }).name).toBe('web');
    expect(platformFromQuery({ platform: 'desktop-app', theme: 'light' }).name).toBe('web');
  });

  it('gives the installed app platform for pwa', () => {
    expect(platformFromQuery({ platform: 'pwa', theme: 'light' }).name).toBe('pwa');
  });

  it('runs telegram on a fake web app in the theme colours', () => {
    const platform = platformFromQuery({ platform: 'telegram', theme: 'dark' }) as TelegramPlatform;
    const webApp = (window as unknown as { Telegram: { WebApp: TelegramWebApp } }).Telegram.WebApp;
    expect(platform.name).toBe('telegram');
    expect(platform.isHost()).toBe(true);
    expect(platform.hostDark()).toBe(true);
    expect(webApp.themeParams).toEqual(TELEGRAM_THEMES.dark);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(platform.launchUser()).toEqual({ firstName: 'Demo', username: 'demo' });
  });

  it('uses the platform parts and web app values of the caller', () => {
    const seen: string[] = [];
    const web = { name: 'web' } as never;
    const parts = {
      webPlatform: web,
      pwaPlatform: web,
      createTelegramPlatform: (webApp: TelegramWebApp) => {
        seen.push(`create ${webApp.initData ?? ''}`);
        return { name: 'telegram' } as TelegramPlatform;
      },
      applyTelegramTheme: (webApp: TelegramWebApp) => {
        seen.push(`theme ${webApp.colorScheme ?? ''}`);
        return 'light' as const;
      },
    };
    platformFromQuery({ platform: 'telegram', theme: 'light' }, { parts, webApp: { initData: 'lab-frame' } });
    expect(seen).toEqual(['theme light', 'create lab-frame']);
  });
});

describe('fakeTelegramWebApp', () => {
  it('opens both link kinds through the open option', () => {
    const opened: string[] = [];
    const webApp = fakeTelegramWebApp('light', { open: (url) => void opened.push(url) });
    webApp.openLink?.('https://example.test/a');
    webApp.openTelegramLink?.('https://t.me/b');
    expect(opened).toEqual(['https://example.test/a', 'https://t.me/b']);
  });
});
