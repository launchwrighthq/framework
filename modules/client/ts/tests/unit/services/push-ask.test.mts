import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { fakeTransport, NOTIFY_PUSH_PATH, PUSH_COOLOFF_MS, PUSH_DISMISSED_KEY, pushAsk, type PushAskEnv } from '../../../src/index.mts';

const KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

function env(over: Partial<PushAskEnv> = {}): PushAskEnv & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { permission: 'default', ios: false, standalone: false, storage: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) }, data, ...over };
}

describe('pushAsk', () => {
  it('asks only when the server allows it and the permission is unanswered', () => {
    expect(pushAsk({ vapidPublicKey: KEY, env: env() }).shouldAsk(true)).toBe(true);
    expect(pushAsk({ vapidPublicKey: KEY, env: env() }).shouldAsk(false)).toBe(false);
    expect(pushAsk({ vapidPublicKey: KEY, env: env({ permission: 'denied' }) }).shouldAsk(true)).toBe(false);
  });

  it('does not ask iOS Safari outside the installed app, where Web Push never arrives', () => {
    expect(pushAsk({ vapidPublicKey: KEY, env: env({ ios: true }) }).shouldAsk(true)).toBe(false);
    expect(pushAsk({ vapidPublicKey: KEY, env: env({ ios: true, standalone: true }) }).shouldAsk(true)).toBe(true);
  });

  it('waits for the cool-off after a "not now"', async () => {
    const clock = fakeClock();
    const e = env();
    const ask = pushAsk({ vapidPublicKey: KEY, env: e, clock });
    ask.dismiss();
    expect(e.data.get(PUSH_DISMISSED_KEY)).toBe(String(clock.now()));
    expect(ask.shouldAsk(true)).toBe(false);
    await clock.advance(PUSH_COOLOFF_MS);
    expect(ask.shouldAsk(true)).toBe(true);
  });

  it('posts the subscription to the notify route /v1/notifications/push-subscriptions', async () => {
    const json = { endpoint: 'https://push.test/1', keys: { p256dh: 'p', auth: 'a' } };
    const registration = {
      pushManager: { getSubscription: async () => null, subscribe: async () => ({ toJSON: () => json }) },
    } as unknown as ServiceWorkerRegistration;
    const transport = fakeTransport({ [`POST ${NOTIFY_PUSH_PATH}`]: () => ({ ok: true }) });
    const e = env({
      permission: 'granted',
      push: { serviceWorker: { ready: Promise.resolve(registration) }, Notification: { permission: 'granted', requestPermission: async () => 'granted' }, hasPushManager: true },
    });
    expect(await pushAsk({ vapidPublicKey: KEY, env: e, fetch: transport.fetch }).accept()).toEqual(json);
    expect(transport.calls.map((c) => [c.method, c.path, c.body])).toEqual([['POST', '/v1/notifications/push-subscriptions', json]]);
  });
});
