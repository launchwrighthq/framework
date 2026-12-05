import { describe, expect, it } from 'vitest';
import { proxyConfig } from '../../src/config.mts';

const PROFILES = { webshare_dc: { driver: 'webshare', apiKey: 'k' }, iproyal: { driver: 'iproyal', username: 'u', password: 'p' } };

/** The config keys of the first issue, as the kernel names them in a BootError. */
function keyOf(input: Record<string, unknown>): string | undefined {
  const parsed = proxyConfig.safeParse(input);
  if (parsed.success) return undefined;
  const issue = parsed.error.issues[0];
  return ['proxy', ...(issue?.path ?? []).map(String)].join('.');
}

describe('proxyConfig', () => {
  it('reads a string task as its chain and fills the task defaults', () => {
    const cfg = proxyConfig.parse({ profiles: PROFILES, tasks: { providers: 'webshare_dc', monitor: { chain: 'webshare_dc|iproyal', maxPerExit: '10' } } });
    expect(cfg.tasks).toEqual({
      providers: { chain: 'webshare_dc', required: true, strictCountry: false },
      monitor: { chain: 'webshare_dc|iproyal', maxPerExit: 10, required: true, strictCountry: false },
    });
    expect({ cooldownMs: cfg.cooldownMs, sync: cfg.sync }).toEqual({ cooldownMs: 60_000, sync: { everyMs: 1_800_000 } });
  });

  it('refuses a chain that names an unknown profile, a profile twice or direct with a profile', () => {
    const cases: Array<[unknown, string]> = [
      ['webshare_dc|nope', 'proxy.tasks.t'],
      ['webshare_dc|webshare_dc', 'proxy.tasks.t'],
      ['direct|webshare_dc', 'proxy.tasks.t'],
      ['webshare_dc||iproyal', 'proxy.tasks.t'],
    ];
    for (const [chain, key] of cases) expect({ chain, key: keyOf({ profiles: PROFILES, tasks: { t: chain } }) }).toEqual({ chain, key });
  });

  it('refuses a fallback that names an unknown profile with the key proxy.fallback', () => {
    expect(keyOf({ profiles: PROFILES, fallback: 'gone' })).toBe('proxy.fallback');
  });

  it('refuses a reserved or badly formed profile name', () => {
    expect(keyOf({ profiles: { direct: { driver: 'fake' } } })).toBe('proxy.profiles.direct');
    expect(keyOf({ profiles: { task: { driver: 'fake' } } })).toBe('proxy.profiles.task');
    expect(keyOf({ profiles: { 'Web-Share': { driver: 'fake' } } })).toBe('proxy.profiles.Web-Share');
  });

  it('refuses the keys of the binding model', () => {
    for (const old of [{ default: 'fake' }, { order: ['fake'] }, { drivers: { fake: {} } }, { bindings: 'db' }]) {
      const parsed = proxyConfig.safeParse(old);
      expect({ old, refused: parsed.success ? [] : parsed.error.issues.flatMap((i) => ('keys' in i ? i.keys : [])) }).toEqual({ old, refused: Object.keys(old) });
    }
  });

  it('upper-cases the countries of the config', () => {
    const cfg = proxyConfig.parse({ profiles: PROFILES, tasks: { t: { chain: 'iproyal', country: 'de' } }, defaultCountry: 'us' });
    expect({ task: cfg.tasks.t?.country, default: cfg.defaultCountry }).toEqual({ task: 'DE', default: 'US' });
  });
});
