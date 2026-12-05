// A fake `window.Telegram.WebApp` with spies, and an independent check of signed initData.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { vi } from 'vitest';
import type { FetchFn, TelegramWebApp } from '../../src/index.mts';

export type FakeWebApp = TelegramWebApp & {
  BackButton: { show: ReturnType<typeof vi.fn>; hide: ReturnType<typeof vi.fn>; onClick: ReturnType<typeof vi.fn>; offClick: ReturnType<typeof vi.fn> };
  HapticFeedback: { impactOccurred: ReturnType<typeof vi.fn>; notificationOccurred: ReturnType<typeof vi.fn>; selectionChanged: ReturnType<typeof vi.fn> };
  /** Fires a WebApp event, as Telegram does. */
  emit(event: string): void;
};

export function fakeWebApp(over: Partial<TelegramWebApp> = {}): FakeWebApp {
  const listeners = new Map<string, Set<() => void>>();
  return {
    initData: '',
    initDataUnsafe: { user: { first_name: 'Ada', last_name: 'L', username: 'ada', language_code: 'en' } },
    colorScheme: 'dark',
    themeParams: { bg_color: '#101010', text_color: '#fafafa' },
    platform: 'android',
    version: '8.0',
    safeAreaInset: { top: 10, bottom: 20, left: 0, right: 0 },
    BackButton: { show: vi.fn(), hide: vi.fn(), onClick: vi.fn(), offClick: vi.fn() },
    HapticFeedback: { impactOccurred: vi.fn(), notificationOccurred: vi.fn(), selectionChanged: vi.fn() },
    openLink: vi.fn(),
    openTelegramLink: vi.fn(),
    ready: vi.fn(),
    expand: vi.fn(),
    setHeaderColor: vi.fn(),
    setBackgroundColor: vi.fn(),
    onEvent: (event, fn) => {
      const set = listeners.get(event) ?? new Set();
      set.add(fn);
      listeners.set(event, set);
    },
    offEvent: (event, fn) => listeners.get(event)?.delete(fn),
    emit: (event) => {
      for (const fn of listeners.get(event) ?? []) fn();
    },
    ...over,
  } as FakeWebApp;
}

/**
 * Checks raw initData the way the server does (Telegram docs: secret = HMAC_SHA256(key
 * "WebAppData", bot token); hash = HMAC_SHA256(secret, sorted lines)). Written apart from the
 * signer under test, with node:crypto.
 */
export function verifyInitData(raw: string, botToken: string): boolean {
  const params = new URLSearchParams(raw);
  const hash = params.get('hash') ?? '';
  params.delete('hash');
  const check = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(check).digest('hex');
  return hash.length === expected.length && timingSafeEqual(Buffer.from(hash), Buffer.from(expected));
}

/** Raw initData with an `auth_date` (seconds) and a bad hash: the client never checks the hash. */
export function initDataAt(authDate: number): string {
  return new URLSearchParams({ user: JSON.stringify({ id: 1, first_name: 'Ada' }), auth_date: String(authDate), hash: 'x' }).toString();
}

/** A fetch whose answer the test gives: the `initData` exchange waits until then. */
export function heldExchange(): { fetch: FetchFn; answer(res: Response): void } {
  let answer: (res: Response) => void = () => undefined;
  const fetch: FetchFn = () =>
    new Promise<Response>((resolve) => {
      answer = resolve;
    });
  return { fetch, answer: (res) => answer(res) };
}
