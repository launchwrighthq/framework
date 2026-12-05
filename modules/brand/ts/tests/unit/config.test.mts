import { resolveApps } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { brandConfig, withAppDirs } from '../../src/config.mts';

describe('withAppDirs', () => {
  it('puts each output folder in the folder of its app in section apps', () => {
    const apps = resolveApps({ apps: { server: { runtime: 'node', path: 'srv/api' }, client: { runtime: 'web', path: 'web/client', servedBy: 'server' }, api: { runtime: 'node', path: 'srv/legacy' } } });
    const cfg = withAppDirs(brandConfig.parse({}), apps);
    expect(cfg.outputs).toMatchObject({ web: 'web/client/public', splash: 'web/client/src/derived', og: 'srv/legacy/src/derived/brand/{slug}', email: 'srv/legacy/src/derived/brand/{slug}' });
  });

  it('keeps an output folder that names no app and an output that is off', () => {
    const cfg = withAppDirs(brandConfig.parse({ outputs: { web: 'public', fonts: false } }), resolveApps({}));
    expect(cfg.outputs.web).toBe('public');
    expect(cfg.outputs.fonts).toBe(false);
    expect(cfg.outputs.og).toBe('apps/api/src/derived/brand/{slug}');
  });
});
