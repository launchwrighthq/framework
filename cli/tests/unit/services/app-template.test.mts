import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { configApps } from '../../../src/config-apps.mts';
import { main } from '../../../src/main.mts';
import { APP_TEMPLATES } from '../../../src/services/app-template.mts';
import { capture, temp } from '../../support/cli.mts';

afterEach(() => {
  vi.restoreAllMocks();
});

const STATUS_MODULES = APP_TEMPLATES['status']?.modules ?? [];

async function project(modules: string[], files: Record<string, string> = {}): Promise<string> {
  const root = await temp();
  const config = `import { defineConfig } from '@launchwrighthq/kernel';\n\nexport default defineConfig({\n  modules: {\n${modules.map((m) => `    ${m}: {},`).join('\n')}\n  },\n  apps: {\n    api: { runtime: 'node', path: 'apps/api' },\n  },\n});\n`;
  await writeFile(join(root, 'launchwright.config.ts'), config);
  await writeFile(join(root, 'package.json'), '{ "name": "acme", "version": "0.2.0", "workspaces": ["packages/*"] }\n');
  await writeFile(join(root, 'VERSION'), '0.2.0\n');
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return root;
}

describe('lw add app --template status', () => {
  it('writes the status app, its config entry, its env.toml in env.files and its section', async () => {
    const root = await project([...STATUS_MODULES, 'env']);
    capture();
    expect(await main(['add', 'app', 'status', '--template', 'status'], { cwd: root })).toBe(0);
    const config = await readFile(join(root, 'launchwright.config.ts'), 'utf8');
    expect(configApps(config)['status']).toEqual({ runtime: 'node', path: 'apps/status', modules: STATUS_MODULES });
    expect(config).toContain("import { statusAppConfig } from '@launchwrighthq/ops';");
    expect(config).toContain('opsStatus: statusAppConfig(process.env)');
    expect(config).toContain("files: ['apps/status/env.toml', 'env.toml']");
    const main_ = await readFile(join(root, 'apps/status/src/main.mts'), 'utf8');
    expect(main_).toContain("export const STATUS_APP = 'status';");
    expect(main_).toContain("import projectConfig from '../../../launchwright.config.ts';");
    expect(JSON.parse(await readFile(join(root, 'apps/status/package.json'), 'utf8'))).toMatchObject({ name: '@acme/status', version: '0.2.0' });
    const keys = (parse(await readFile(join(root, 'apps/status/env.toml'), 'utf8')) as { keys: Record<string, { apps: string[] }> }).keys;
    expect(Object.keys(keys)).toEqual(['STATUS_HOME_CHAT_ID', 'STATUS_OWNERS', 'STATUS_APP_URL']);
    for (const key of Object.values(keys)) expect(key.apps).toEqual(['status']);
    expect(JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).workspaces).toEqual(['packages/*', 'apps/status']);
  });

  it('copies the first deploy target for the status app and keeps the old target the default', async () => {
    const root = await project(STATUS_MODULES, { 'deploy/targets.toml': 'project = "acme"\n\n[targets.prod]\ndriver = "compose-ssh"\napp = "api"\nhosts = ["web-1"]\n' });
    capture();
    expect(await main(['add', 'app', 'status', '--template', 'status'], { cwd: root })).toBe(0);
    const targets = parse(await readFile(join(root, 'deploy/targets.toml'), 'utf8')) as { default: string; targets: Record<string, unknown> };
    expect(targets.default).toBe('prod');
    expect(targets.targets['status']).toEqual({ driver: 'compose-ssh', hosts: ['web-1'], app: 'status' });
  });

  it('refuses a project that lacks a module of the template, and an unknown template', async () => {
    const root = await project(['db', 'queue']);
    const io = capture();
    expect(await main(['add', 'app', 'status', '--template', 'status'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('the status template needs the modules secrets, http, telegram, observe, ops; run lw add secrets');
    expect(await main(['add', 'app', 'status', '--template', 'nope'], { cwd: root })).toBe(2);
    expect(io.err.join('')).toContain('no app template nope; templates: status');
  });

  it('keeps lw add app without a template as it was', async () => {
    const root = await project(STATUS_MODULES);
    capture();
    expect(await main(['add', 'app', 'worker', '--runtime', 'node'], { cwd: root })).toBe(0);
    expect(configApps(await readFile(join(root, 'launchwright.config.ts'), 'utf8'))['worker']).toEqual({ runtime: 'node', path: 'apps/worker' });
  });
});

