import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type SafeFetch } from '@launchwrighthq/http';
import { type App, createApp, provider } from '@launchwrighthq/kernel';
import { secretsProvider } from '@launchwrighthq/secrets';
import { afterEach, describe, expect, it } from 'vitest';
import { CADDY_ROOT_CERT, MANIFEST, MONITORING, MONITORING_TARGETS, MonitoringService, monitoringCommand, monitoringConfig, monitoringProvider } from '../../../src/index.mts';
import { fullConfig, SECRET_VALUES } from '../../support/full-config.mts';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

async function boot(monitoring: Record<string, unknown>, withSecrets = true): Promise<App> {
  const app = createApp({
    providers: withSecrets ? [secretsProvider, monitoringProvider] : [monitoringProvider],
    config: { ...(withSecrets ? { secrets: { default: 'fake', drivers: { fake: { values: SECRET_VALUES } } } } : {}), monitoring },
  });
  await app.boot();
  return app;
}

async function run(app: App, args: string[]) {
  const cwd = mkdtempSync(join(tmpdir(), 'lw-monitoring-cmd-'));
  roots.push(cwd);
  const out: string[] = [];
  const err: string[] = [];
  const code = await monitoringCommand.run(args, { app, cwd, out: (l) => out.push(l), err: (l) => err.push(l) });
  return { code, out, err, cwd };
}

describe('lw monitoring', () => {
  it('render writes the files to deploy/monitoring and lists the secrets by name, never by value', async () => {
    const app = await boot(fullConfig());
    const r = await run(app, ['render']);
    expect(r.code).toBe(0);
    expect(r.out[0]).toBe(`wrote 12 files to ${join(r.cwd, 'deploy/monitoring')}`);
    expect(readFileSync(join(r.cwd, 'deploy/monitoring/compose.yml'), 'utf8')).toContain('name: acme-monitoring');
    expect(r.out.join('\n')).toContain('MON_MONITORING_TELEGRAM_TOKEN  <- MONITORING_TELEGRAM_TOKEN  alertmanager receiver ops: telegram bot token');
    expect(r.out.join('\n')).not.toContain('sekret');
    expect(existsSync(join(r.cwd, 'deploy/monitoring/.env'))).toBe(false);
  });

  it('render removes a file that a previous render wrote and this one does not', async () => {
    const app = await boot(fullConfig());
    const first = await run(app, ['render']);
    const dir = join(first.cwd, 'deploy/monitoring');
    expect(existsSync(join(dir, 'vmalert/rules/certs.yml'))).toBe(true);
    const off = await boot({ ...fullConfig(), blackbox: { enabled: false } });
    expect(await monitoringCommand.run(['render'], { app: off, cwd: first.cwd, out: () => undefined, err: () => undefined })).toBe(0);
    expect(existsSync(join(dir, 'vmalert/rules/certs.yml'))).toBe(false);
    expect(readFileSync(join(dir, MANIFEST), 'utf8')).not.toContain('certs.yml');
  });

  it('render prints the root certificate path of Caddy for glitchtip.tls internal', async () => {
    const full = fullConfig() as Record<string, Record<string, unknown>>;
    full.glitchtip!.tls = 'internal';
    const r = await run(await boot(full), ['render']);
    const json = await run(await boot(full), ['render', '--json']);
    expect(r.out.at(-1)).toBe(`glitchtip.tls internal: install the root certificate of Caddy in each browser and client; it is ${CADDY_ROOT_CERT} in the caddy container`);
    expect((JSON.parse(json.out.join('\n')) as { rootCertificate?: string }).rootCertificate).toBe(CADDY_ROOT_CERT);
  });

  it('render --json prints the dir, files and secrets', async () => {
    const r = await run(await boot({}), ['render', '--json']);
    const j = JSON.parse(r.out.join('\n')) as { files: string[]; secrets: unknown[] };
    expect(j.files).toContain('compose.yml');
    expect(j.secrets).toEqual([]);
  });

  it('up hands the stack to the target and prints the secret names it gave', async () => {
    const app = await boot({ ...fullConfig(), targets: { default: 'fake' } });
    const r = await run(app, ['up']);
    expect(r.code).toBe(0);
    expect(r.out[0]).toBe('fake: 12 files, stack started');
    expect(r.out[2]).toMatch(/^secrets given: MON_GLITCHTIP_DB_PASSWORD, /);
    expect(r.out.join('\n')).not.toContain('sekret');
    expect(app.get(MONITORING_TARGETS).driver('fake').name).toBe('fake');
  });

  it('up with the local target writes .env at 0600 in a folder outside the project', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lw-monitoring-box-'));
    roots.push(root);
    const app = await boot({ ...fullConfig(), targets: { default: 'local', drivers: { local: { dir: join(root, 'stack'), start: false } } } });
    const r = await run(app, ['up', '--target=local']);
    expect(r.code).toBe(0);
    expect(r.out[0]).toBe(`local: 12 files written; start the stack with docker compose up -d in ${join(root, 'stack')}`);
    const env = readFileSync(join(root, 'stack/.env'), 'utf8');
    expect(env).toContain(`MON_MONITORING_OPS_HASH='${SECRET_VALUES.MONITORING_OPS_HASH}'`);
    expect(statSync(join(root, 'stack/.env')).mode & 0o777).toBe(0o600);
  });

  it('up exits 1 with the code when a secret is missing or no target is set', async () => {
    const noSecrets = await run(await boot({ ...fullConfig(), targets: { default: 'fake' } }, false), ['up']);
    expect(noSecrets.code).toBe(1);
    expect(noSecrets.err[0]).toMatch(/^monitoring\.secrets\.unavailable: /);
    const noTarget = await run(await boot({}), ['up']);
    expect(noTarget.code).toBe(1);
    expect(noTarget.err[0]).toMatch(/^monitoring\.target\.unset: /);
  });

  it('up refuses a local target folder inside a git checkout', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lw-monitoring-repo-'));
    roots.push(root);
    writeFileSync(join(root, '.git'), 'gitdir: elsewhere\n');
    const app = await boot({ ...fullConfig(), targets: { default: 'local', drivers: { local: { dir: join(root, 'deploy/monitoring') } } } });
    const r = await run(app, ['up']);
    expect(r.code).toBe(1);
    expect(r.err[0]).toMatch(/^monitoring\.target\.git: /);
    expect(existsSync(join(root, 'deploy/monitoring/.env'))).toBe(false);
  });

  it('status prints one row per service, exits 1 when one is down, and an unknown argument exits 2', async () => {
    // A later provider rebinds MONITORING with a fetch that answers in memory, so no test calls a real port.
    const fetch: SafeFetch = async (url) => new Response('', { status: String(url).includes(':9093') ? 503 : 200 });
    const cfg = monitoringConfig.parse({ proxy: { mode: 'none' } });
    const app = createApp({
      providers: [
        monitoringProvider,
        provider({
          name: 'test-fetch',
          requires: ['monitoring'],
          register: (a) => a.singleton(MONITORING, (c) => new MonitoringService(cfg, { targets: c.get(MONITORING_TARGETS), fetch, now: () => 0 })),
        }),
      ],
      config: {},
    });
    await app.boot();
    const r = await run(app, ['status']);
    expect(r.code).toBe(1);
    expect(r.out[0]).toMatch(/^service +state +time +detail +url$/);
    expect(r.out).toContain('alertmanager     down   0 ms  HTTP 503  http://127.0.0.1:9093/-/healthy');
    const json = await run(app, ['status', '--json']);
    expect((JSON.parse(json.out.join('\n')) as unknown[]).length).toBe(6);
    expect((await run(app, ['status', '--all'])).code).toBe(2);
    expect((await run(app, [])).err[0]).toMatch(/^usage: lw monitoring render/);
  });
});
