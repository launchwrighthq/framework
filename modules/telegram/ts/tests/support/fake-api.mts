// Binds the fetch of a FakeBotApi as TELEGRAM_FETCH, so the Bot API calls of a booted app reach the
// fake and the global fetch stays untouched.
import { provider, type Provider } from '@launchwrighthq/kernel';
import type { FakeBotApi } from '../../src/testing/index.mts';
import { TELEGRAM_FETCH } from '../../src/tokens.mts';

export function fakeApiProvider(fake: FakeBotApi): Provider {
  return provider({ name: 'test-telegram-fetch', register: (app) => app.instance(TELEGRAM_FETCH, fake.fetch) });
}
