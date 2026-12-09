// The local Vite plugin interface of client. The typecheck assigns it to the real `Plugin` of
// Vite, so a Vite change that refuses a plugin of this package fails the gate.
import type { Plugin } from 'vite';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { devTelegramHost, miniAppShell, precacheServiceWorker } from '../../../src/index.mts';
import type { VitePlugin } from '../../../src/services/vite-plugin.mts';

describe('VitePlugin', () => {
  it('is a plugin that Vite accepts', () => {
    const plugins: Plugin[] = [devTelegramHost({ botToken: '1:test' }), miniAppShell(), precacheServiceWorker()];
    expectTypeOf<VitePlugin>().toExtend<Plugin>();
    expect(plugins.map((p) => p.name)).toEqual(['launchwright:dev-telegram-host', 'launchwright:mini-app-shell', 'launchwright:precache-service-worker']);
  });
});
