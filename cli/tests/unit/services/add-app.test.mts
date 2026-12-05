import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { configApps } from '../../../src/config-apps.mts';
import { main } from '../../../src/main.mts';
import { capture, FRAMEWORK_VERSION, temp } from '../../support/cli.mts';

afterEach(() => {
  vi.restoreAllMocks();
});

async function project(config: string, files: Record<string, string> = {}): Promise<string> {
  const root = await temp();
  await writeFile(join(root, 'launchwright.config.ts'), config);
  await writeFile(join(root, 'package.json'), '{ "name": "acme", "version": "0.1.0", "workspaces": ["apps/*", "packages/*"] }\n');
  await writeFile(join(root, 'VERSION'), '0.1.0\n');
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

describe('lw add app', () => {
  it('writes the folder, the config entry and a virtual uv root for a Python app', async () => {
    const root = await project("import { defineConfig } from '@launchwrighthq/kernel';\n\nexport default defineConfig({\n  modules: {},\n});\n", { 'apps/api/src/routes.mts': '' });
    capture();
    expect(await main(['add', 'app', 'reports', '--runtime', 'python'], { cwd: root })).toBe(0);
    const apps = configApps(await readFile(join(root, 'launchwright.config.ts'), 'utf8'));
    expect(apps).toEqual({ api: { runtime: 'node', path: 'apps/api' }, reports: { runtime: 'python', path: 'apps/reports' } });
    expect(await readFile(join(root, 'apps/reports/pyproject.toml'), 'utf8')).toContain('name = "acme-reports"');
    expect(await readFile(join(root, 'apps/reports/src/acme_reports/__init__.py'), 'utf8')).toBe('');
    expect(await readFile(join(root, 'pyproject.toml'), 'utf8')).toBe('[tool.uv]\npackage = false\n\n[tool.uv.workspace]\nmembers = ["apps/reports"]\n');
  });

  it('adds a node app outside the workspaces to package.json workspaces', async () => {
    const root = await project('export default { modules: {}, apps: {} };\n');
    capture();
    expect(await main(['add', 'app', 'edge', '--runtime', 'node', '--path', 'services/edge'], { cwd: root })).toBe(0);
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { workspaces: string[] };
    expect(pkg.workspaces).toEqual(['apps/*', 'packages/*', 'services/edge']);
    expect(JSON.parse(await readFile(join(root, 'services/edge/package.json'), 'utf8'))).toMatchObject({ name: '@acme/edge', private: true });
  });

  it('writes a web app with no ssr key, so the app renders on the server by default', async () => {
    const root = await project("export default { modules: {}, apps: { api: { runtime: 'node', path: 'apps/api' } } };\n");
    capture();
    expect(await main(['add', 'app', 'shop', '--runtime', 'web'], { cwd: root })).toBe(0);
    const apps = configApps(await readFile(join(root, 'launchwright.config.ts'), 'utf8'));
    expect(apps.shop).toEqual({ runtime: 'web', path: 'apps/shop' });
  });

  it('refuses a missing runtime and an existing folder', async () => {
    const root = await project('export default { modules: {}, apps: {} };\n', { 'apps/x/keep': '' });
    const io = capture();
    expect(await main(['add', 'app', 'y'], { cwd: root })).toBe(2);
    expect(await main(['add', 'app', 'x', '--runtime', 'web'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('lw add app needs --runtime node|python|web');
    expect(io.err.join('')).toContain('apps/x exists; pick another --path');
  });
});

describe('lw add <module> --app', () => {
  it('adds the module to the app and its requirement to the app pyproject behind a virtual root', async () => {
    const root = await project("export default defineConfig({\n  modules: {},\n  apps: {\n    reports: { runtime: 'python', path: 'apps/reports', modules: [] },\n  },\n});\n", {
      'pyproject.toml': '[tool.uv]\npackage = false\n\n[tool.uv.workspace]\nmembers = ["apps/*"]\n',
      'apps/reports/pyproject.toml': '[project]\nname = "acme-reports"\nversion = "0.1.0"\ndependencies = []\n',
    });
    capture();
    expect(await main(['add', 'weights', '--app', 'reports', '--no-install'], { cwd: root })).toBe(0);
    const text = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    expect(configApps(text).reports!.modules).toEqual(['storage', 'weights']);
    expect(await readFile(join(root, 'apps/reports/pyproject.toml'), 'utf8')).toContain(`"launchwright-weights~=${FRAMEWORK_VERSION}",`);
    const rootToml = await readFile(join(root, 'pyproject.toml'), 'utf8');
    expect(rootToml).not.toContain('[project]');
    expect(rootToml).toContain(`launchwright-weights = { git = "https://github.com/launchwrighthq/framework", tag = "v${FRAMEWORK_VERSION}", subdirectory = "modules/weights/py" }`);
  });
});

describe('lw add <module> --app with the default modules list', () => {
  it('keeps an app with no modules list, so the app still starts the other modules', async () => {
    const config = "export default defineConfig({\n  modules: { queue: {}, mail: {} },\n  apps: {\n    api: { runtime: 'node', path: 'apps/api' },\n  },\n});\n";
    const root = await project(config);
    const io = capture();
    expect(await main(['add', 'rbac', '--app', 'api', '--no-install'], { cwd: root })).toBe(0);
    const text = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    expect(configApps(text).api).toEqual({ runtime: 'node', path: 'apps/api' });
    expect(text).toContain('rbac: {');
    expect(io.out.join('')).toContain('apps.api has no modules list, so it starts rbac with every other module of modules');
  });

  it('refuses a module with no package for the runtime of the app', async () => {
    const config = "export default defineConfig({\n  modules: {},\n  apps: {\n    api: { runtime: 'node', path: 'apps/api', modules: [] },\n  },\n});\n";
    const root = await project(config);
    const io = capture();
    expect(await main(['add', 'weights', '--app', 'api', '--no-install'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('module weights has no package for the node app api');
    expect(await readFile(join(root, 'launchwright.config.ts'), 'utf8')).toBe(config);
  });
});

describe('lw check app rules', () => {
  it('fails on a module that modules does not hold, two apps with one path and a missing folder', async () => {
    const root = await project("export default {\n  modules: { queue: {} },\n  apps: {\n    a: { runtime: 'node', path: 'apps/a', modules: ['mail'] },\n    b: { runtime: 'node', path: 'apps/a' },\n    c: { runtime: 'python' },\n  },\n};\n", { 'apps/a/src/.gitkeep': '' });
    const io = capture();
    expect(await main(['check'], { cwd: root })).toBe(1);
    const out = io.out.join('');
    expect(out).toContain('launchwright.config.ts apps.config apps.a.modules: app a names module mail, which modules does not hold');
    expect(out).toContain('launchwright.config.ts apps.config apps.b.path: apps a and b share the path apps/a');
    expect(out).toContain('launchwright.config.ts apps.path apps.c: the folder apps/c is missing');
  });

  it('fails on a Python app that is not a uv workspace member', async () => {
    const root = await project("export default { modules: {}, apps: { ai: { runtime: 'python' } } };\n", { 'apps/ai/pyproject.toml': '[project]\nname = "x"\n', 'pyproject.toml': '[tool.uv.workspace]\nmembers = ["packages/*"]\n' });
    const io = capture();
    expect(await main(['check'], { cwd: root })).toBe(1);
    expect(io.out.join('')).toContain('pyproject.toml apps.uv-member Python app ai (apps/ai) is not a uv workspace member');
  });
});

describe('lw upgrade', () => {
  it('writes the default apps whose folder exists into a config with no section apps', async () => {
    const root = await project("export default defineConfig({\n  modules: {},\n});\n", { 'apps/api/src/routes.mts': '', 'apps/console/src/.gitkeep': '' });
    await writeFile(join(root, 'package.json'), '{ "name": "acme", "dependencies": { "@launchwrighthq/kernel": "workspace:*" } }\n');
    const io = capture();
    expect(await main(['upgrade', '--no-install'], { cwd: root })).toBe(0);
    expect(io.out.join('')).toContain('wrote    apps (api, console) to launchwright.config.ts');
    expect(configApps(await readFile(join(root, 'launchwright.config.ts'), 'utf8'))).toEqual({
      api: { runtime: 'node', path: 'apps/api' },
      console: { runtime: 'web', path: 'apps/console', servedBy: 'api', ssr: false },
    });
  });
});
