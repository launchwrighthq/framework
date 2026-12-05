import { describe, expect, it } from 'vitest';
import { addConfigImports, addConfigModule, addDriverPick, addKernelImports, configModules, hasRootObject, removeConfigImports, removeConfigModule } from '../../src/config-edit.mts';

const text = `import { defineConfig } from '@launchwrighthq/kernel';

// modules: { fake: {} } in a comment
export default defineConfig({
  name: 'shop',
  modules: {
    auth: { methods: ['magic-link', "x}"] },
    'ai-media': {},
    /* a note, with a comma */
    telegram: {
      submodules: ['engine', 'miniapp'],
    },
  },
  drivers: { local: { cache: 'memory' } },
});
`;

describe('config text', () => {
  it('reads the module names past strings, comments and nested objects', () => {
    expect(configModules(text)).toEqual(['auth', 'ai-media', 'telegram']);
    expect(configModules('export default {};\n')).toEqual([]);
  });

  it('finds no root object in a config that exports a variable', () => {
    expect(hasRootObject(text)).toBe(true);
    expect(hasRootObject('const config = { dev: {} };\nexport default config;\n')).toBe(false);
  });

  it('adds a module after the last one, and a quoted key when it needs one', () => {
    const added = addConfigModule(addConfigModule(text, 'rbac'), 'gpu-image', "{ driver: 'x' }");
    expect(configModules(added)).toEqual(['auth', 'ai-media', 'telegram', 'rbac', 'gpu-image']);
    expect(added).toContain("    },\n    rbac: {},\n    'gpu-image': { driver: 'x' },\n  },\n  drivers");
    expect(addConfigModule(text, 'auth')).toBe(text);
  });

  it('adds a modules object when the config has none', () => {
    const added = addConfigModule("export default defineConfig({\n  name: 'x',\n});\n", 'db');
    expect(added).toBe("export default defineConfig({\n  modules: {\n    db: {},\n  },\n  name: 'x',\n});\n");
    expect(addConfigModule("export default defineConfig({ modules: {} });\n", 'db')).toBe("export default defineConfig({ modules: {\n  db: {},\n} });\n");
  });

  it('removes a module with its lines, and add then remove gives the same text', () => {
    const removed = removeConfigModule(text, 'telegram');
    expect(configModules(removed)).toEqual(['auth', 'ai-media']);
    expect(removed).not.toContain('submodules');
    expect(removeConfigModule(addConfigModule(text, 'rbac'), 'rbac')).toBe(text);
    expect(removeConfigModule(text, 'none')).toBe(text);
  });

  it('adds each missing import line after the last import, once', () => {
    const line = "import { forwardTargets } from '@launchwrighthq/http';";
    const added = addConfigImports(text, [line, line]);
    expect(added).toBe(`import { defineConfig } from '@launchwrighthq/kernel';\n${line}\n${text.slice(text.indexOf('\n') + 1)}`);
    expect(addConfigImports(added, [line])).toBe(added);
    expect(addConfigImports('export default {};\n', [line])).toBe(`${line}\nexport default {};\n`);
  });

  it('removes an import line only when the rest of the text no longer calls its names', () => {
    const line = "import { forwardTargets } from '@launchwrighthq/http';";
    const added = addConfigImports(text, [line]);
    expect(removeConfigImports(added, [line])).toBe(text);
    const called = added.replace('  name: ', '  t: forwardTargets(process.env),\n  name: ');
    expect(removeConfigImports(called, [line])).toBe(called);
  });

  it('adds after a last entry without a trailing comma', () => {
    const added = addConfigModule("export default defineConfig({\n  modules: {\n    db: {}\n  }\n});\n", 'rbac');
    expect(added).toBe("export default defineConfig({\n  modules: {\n    db: {},\n    rbac: {},\n  }\n});\n");
  });

  it('adds a driver pick to each environment, and drivers when the config has none', () => {
    expect(addDriverPick(text, 'tunnel', 'fake', ['local', 'production'])).toContain(
      "  drivers: { local: { cache: 'memory', tunnel: 'fake' }, production: { tunnel: 'fake' } },\n",
    );
    expect(addDriverPick("export default defineConfig({\n  name: 'x',\n});\n", 'db', 'pglite', ['local'])).toBe(
      "export default defineConfig({\n  name: 'x',\n  drivers: {\n    local: { db: 'pglite' },\n  },\n});\n",
    );
    expect(() => addDriverPick(text, 'cache', 'redis', ['local'])).toThrow('drivers.local.cache is set already');
  });

  it('throws on a file without a config object', () => {
    expect(() => configModules('export const x = 1;\n')).toThrow('has no defineConfig');
  });
});

describe('addKernelImports', () => {
  const call = "export default defineConfig({ modules: { proxy: envProfiles(process.env, 'PROXY', { tasks: [] }) } });\n";

  it('adds a called helper to the kernel import', () => {
    const text = `import { defineConfig } from '@launchwrighthq/kernel';\n${call}`;
    expect(addKernelImports(text, ['envProfiles'])).toBe(`import { defineConfig, envProfiles } from '@launchwrighthq/kernel';\n${call}`);
  });

  it('leaves the text as it is when the helper is imported or not called', () => {
    const imported = `import { defineConfig, envProfiles } from '@launchwrighthq/kernel';\n${call}`;
    expect(addKernelImports(imported, ['envProfiles'])).toBe(imported);
    const plain = "import { defineConfig } from '@launchwrighthq/kernel';\nexport default defineConfig({});\n";
    expect(addKernelImports(plain, ['envProfiles'])).toBe(plain);
  });

  it('adds a kernel import when the file has none', () => {
    expect(addKernelImports(call, ['envProfiles'])).toBe(`import { envProfiles } from '@launchwrighthq/kernel';\n${call}`);
  });
});
