import { describe, expect, it } from 'vitest';
import { INSTALLED_KEY, type InstallEnv, installPlatform, installSteps, iosMajorVersion, watchInstallPrompt } from '../../../src/index.mts';

const IOS_26 = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Mobile/15E148 Safari/604.1';
const IOS_17 = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

function env(userAgent: string, stored: Record<string, string> = {}, touch = true) {
  const handlers = new Map<string, (e: Event) => void>();
  const data = new Map(Object.entries(stored));
  const e: InstallEnv = {
    addEventListener: (type, listener) => handlers.set(type, listener),
    storage: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) },
    standalone: false,
    agent: { userAgent, touch },
  };
  return { e, data, emit: (type: string, event: Event) => handlers.get(type)?.(event) };
}

describe('the install guide', () => {
  it('reads the real iOS major from Version when the OS token is frozen', () => {
    expect(iosMajorVersion({ userAgent: IOS_26, touch: true })).toBe(26);
  });

  it('gives Safari on iOS 26 the More menu walk and an older Safari the share bar walk', () => {
    expect(installSteps('ios-safari', 26)).toEqual(['ios-more', 'ios-share-menu', 'ios-view-more', 'ios-add', 'ios-confirm-webapp']);
    expect(installSteps('ios-safari', 17)).toEqual(['ios-share-bar', 'ios-add', 'ios-confirm']);
  });

  it('tells an iPad with a Mac user agent from a desktop by touch', () => {
    expect(installPlatform({ userAgent: IPAD, touch: true })).toBe('ios-safari');
    expect(installPlatform({ userAgent: IPAD, touch: false })).toBe('desktop');
  });
});

describe('watchInstallPrompt', () => {
  it('holds the browser prompt, shows it once and gives the outcome', async () => {
    const w = env(ANDROID);
    const install = watchInstallPrompt(w.e);
    let prevented = false;
    const event = Object.assign(new Event('beforeinstallprompt'), {
      prompt: () => Promise.resolve(),
      userChoice: Promise.resolve({ outcome: 'accepted' }),
      preventDefault: () => {
        prevented = true;
      },
    });
    w.emit('beforeinstallprompt', event);
    expect(prevented).toBe(true);
    expect(install.get().canPrompt).toBe(true);
    expect(await install.prompt()).toBe('accepted');
    expect(await install.prompt()).toBeNull();
  });

  it('records appinstalled and stops the offer', () => {
    const w = env(IOS_17);
    const install = watchInstallPrompt(w.e);
    expect(install.shouldOffer()).toBe(true);
    w.emit('appinstalled', new Event('appinstalled'));
    expect(w.data.get(INSTALLED_KEY)).toBe('1');
    expect(install.shouldOffer()).toBe(false);
  });

  it('makes no offer on a desktop even with a held prompt', () => {
    const w = env(DESKTOP, {}, false);
    const install = watchInstallPrompt(w.e);
    w.emit('beforeinstallprompt', Object.assign(new Event('beforeinstallprompt'), { prompt: () => Promise.resolve(), userChoice: Promise.resolve({ outcome: 'dismissed' }) }));
    expect(install.shouldOffer()).toBe(false);
  });
});
