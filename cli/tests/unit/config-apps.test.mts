import { describe, expect, it } from 'vitest';
import { addAppModule, addConfigApp, configApps } from '../../src/config-apps.mts';
import { configLiteral, moduleKeyLiteral, nodeAppPath } from '../../src/config-literal.mts';

const config = `import { defineConfig } from '@launchwrighthq/kernel';

export default defineConfig({
  modules: { queue: {}, release: { base: 'trunk' } },
  apps: {
    // The HTTP app.
    web: { runtime: 'node', path: 'apps/web', modules: ['queue'] },
    reports: { runtime: 'python', processes: { worker: { command: "acme-worker", lanes: ['task'], port: false } } },
  },
});
`;

describe('configApps', () => {
  it('reads section apps as a literal with no code run', () => {
    expect(configApps(config)).toEqual({
      web: { runtime: 'node', path: 'apps/web', modules: ['queue'] },
      reports: { runtime: 'python', processes: { worker: { command: 'acme-worker', lanes: ['task'], port: false } } },
    });
    expect(nodeAppPath(config)).toBe('apps/web');
    expect(moduleKeyLiteral(config, 'release', 'base')).toBe('trunk');
  });

  it('gives the default apps and apps/api for a config with no section apps', () => {
    const plain = 'export default { modules: {} };\n';
    expect(Object.keys(configApps(plain))).toEqual(['api', 'client', 'console', 'ai']);
    expect(nodeAppPath(plain)).toBe('apps/api');
  });

  it('refuses an apps value that is not a literal', () => {
    expect(() => configLiteral('export default { apps: makeApps() };\n', 'apps')).toThrow(/must be a literal/);
  });
});

describe('addConfigApp and addAppModule', () => {
  it('adds an app entry and a module to the modules list of an app', () => {
    const added = addConfigApp(config, 'admin', "{ runtime: 'python', path: 'apps/admin' }");
    expect(configApps(added).admin).toEqual({ runtime: 'python', path: 'apps/admin' });
    const moduled = addAppModule(added, 'web', 'auth');
    expect(configApps(moduled).web!.modules).toEqual(['queue', 'auth']);
    expect(addAppModule(moduled, 'web', 'auth')).toBe(moduled);
  });

  it('keeps an app with no modules list, which starts every module of modules by default', () => {
    expect(addAppModule(config, 'reports', 'auth')).toBe(config);
    const plain = "export default defineConfig({\n  modules: { queue: {}, mail: {}, auth: {} },\n});\n";
    expect(addAppModule(plain, 'api', 'auth')).toBe(plain);
  });

  it('refuses an app that exists and an app that is absent', () => {
    expect(() => addConfigApp(config, 'web', '{}')).toThrow(/apps\.web exists already/);
    expect(() => addAppModule(config, 'nope', 'auth')).toThrow(/has no app nope/);
  });
});
