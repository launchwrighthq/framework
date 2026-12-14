// The playground boots with every module on local drivers, and a project without the
// `tenancy` module boots too (one default tenant).
import { CONFIG } from '@launchwrighthq/kernel';
import { PROXY } from '@launchwrighthq/proxy';
import { afterEach, describe, expect, it } from 'vitest';
import { MODULE_PROVIDERS } from '../../apps/api/src/main.mts';
import { type Booted, bootPlayground, configWith } from '../support/playground.mts';

let booted: Booted | undefined;
afterEach(async () => {
  await booted?.app.shutdown();
  booted = undefined;
});

describe('playground boot', () => {
  it('boots every module provider with the local drivers', async () => {
    booted = await bootPlayground();
    const bound = new Set(booted.app.bindings().map((b) => b.boundBy));
    // Each module that binds a service is in the app; build, ci and the other build-time modules bind none.
    for (const name of ['db', 'cache', 'queue', 'storage', 'http', 'auth', 'rbac', 'audit', 'api', 'console', 'payments', 'webhooks', 'telegram', 'llm', 'tenancy']) {
      expect(bound.has(name), name).toBe(true);
    }
    expect(MODULE_PROVIDERS.length).toBeGreaterThanOrEqual(41);
    expect(booted.app.get(CONFIG).section<{ default: string }>('queue').default).toBe('postgres');
    expect(booted.app.get(CONFIG).section<{ default: string }>('cache').default).toBe('memory');
  });

  it('builds the llm and proxy sections from env keys through envProfiles', async () => {
    booted = await bootPlayground();
    const config = booted.app.get(CONFIG);
    const llm = config.section<{ profiles: Record<string, { driver: string; defaultModel?: string }>; tasks: Record<string, string> }>('llm');
    expect(llm.profiles['fake']).toMatchObject({ driver: 'fake', defaultModel: 'fake-1' });
    expect(llm.tasks).toEqual({ 'chat.reply': 'fake', 'i18n.translate': 'fake', 'partners.landings': 'fake' });
    const proxy = config.section<{ profiles: Record<string, { driver: string }>; tasks: Record<string, unknown> }>('proxy');
    expect(proxy.profiles['fake']?.driver).toBe('fake');
    expect(booted.app.get(PROXY).profiles.names()).toEqual(['fake']);
  });

  it('boots a single-tenant project without the tenancy module', async () => {
    const config = configWith((c) => {
      delete c.modules['tenancy'];
      c.modules['db'] = { ...c.modules['db'], defaultTenant: true };
    });
    booted = await bootPlayground({ without: ['tenancy'], config });
    const res = await booted.hono.request('https://playground.test/status');
    expect(res.status).toBe(200);
  });
});

