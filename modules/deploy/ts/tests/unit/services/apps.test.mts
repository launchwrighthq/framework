import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appsContract, createConfigStore, resolveApps } from '@launchwrighthq/kernel';
import { appServices, composeSettings, configApps, parseApps, processesOf, readApps, serviceName } from '../../../src/index.mts';

const APPS_JSON = readFileSync(join(import.meta.dirname, '..', '..', '..', '..', 'fixtures', 'apps', 'apps.json'), 'utf8');
const apps = parseApps(APPS_JSON);
/** The ports that the target gives the services with a port. */
const API_PORT = 3000;
const ADMIN_PORT = 8000;
const own = { api: { port: API_PORT, health: '/health', domain: 'app.example.com' }, 'admin-serve': { port: ADMIN_PORT, health: '/health' } };
/** The env variable of the setting `http.forward.targets`, the name that `lw dev` gives it too. */
const FORWARD_TARGETS_ENV = 'LW_HTTP_FORWARD_TARGETS';
/** The address of each process service with a port, as the services of the node app api get it. */
const FORWARD = JSON.stringify({ 'api.api': `http://api:${API_PORT}`, 'admin.serve': `http://admin-serve:${ADMIN_PORT}` });
const env = (app: string, process: string) => ({ LW_APP: app, LW_PROCESS: process });

describe('parseApps', () => {
  it('reads each app with its runtime, path and processes', () => {
    expect(apps.map((a) => [a.name, a.runtime, a.path, a.processes.map((p) => p.name)])).toEqual([
      ['api', 'node', 'apps/api', ['api']],
      ['console', 'web', 'apps/console', []],
      ['admin', 'python', 'apps/admin', ['serve']],
      ['processing', 'python', 'apps/processing', ['worker', 'control']],
    ]);
  });

  it('keeps the modules list of a process that the apps contract gives', () => {
    const resolved = resolveApps({
      modules: { queue: {}, storage: {} },
      apps: { jobs: { runtime: 'python', path: 'apps/jobs', processes: { worker: { command: 'jobs-worker', modules: ['queue'] }, control: { command: 'jobs-control' } } } },
    });
    const [jobs] = parseApps(JSON.stringify(appsContract(resolved)));
    expect(jobs?.processes.map((p) => [p.name, p.modules])).toEqual([
      ['worker', ['queue']],
      ['control', undefined],
    ]);
  });

  it('names the file and the key path of an invalid app', () => {
    expect(() => parseApps('{"apps":{"x":{"runtime":"ruby","path":"apps/x"}}}', 'contracts/apps.json')).toThrow(
      expect.objectContaining({ code: 'deploy.apps.invalid', context: expect.objectContaining({ file: 'contracts/apps.json', problems: [expect.stringMatching(/^apps\.x\.runtime: /)] }) }),
    );
  });

  it('keeps servedBy, ssr and miniApp of a web app from the apps contract', () => {
    const resolved = resolveApps({ apps: { api: { runtime: 'node' }, client: { runtime: 'web', miniApp: true }, console: { runtime: 'web', ssr: false } } });
    const [api, client, panel] = parseApps(JSON.stringify(appsContract(resolved)));
    expect(client).toMatchObject({ servedBy: 'api', ssr: { enabled: true, stream: true }, miniApp: { mount: '/tg/', ssr: { enabled: true, stream: true } } });
    expect(panel).toMatchObject({ servedBy: 'api', ssr: { enabled: false, stream: true } });
    expect([api?.ssr, panel?.miniApp]).toEqual([undefined, undefined]);
  });

  it('reads the count of a process, and a process with none reads as 1', () => {
    const resolved = resolveApps({ apps: { jobs: { runtime: 'python', path: 'apps/jobs', processes: { web: { command: 'jobs-web', count: 4 }, control: { command: 'jobs-control' } } } } });
    const [jobs] = parseApps(JSON.stringify(appsContract(resolved)));
    expect(jobs?.processes.map((p) => [p.name, p.count])).toEqual([
      ['web', 4],
      ['control', 1],
    ]);
  });
});

describe('configApps', () => {
  it('gives the apps of config section apps, which resolveApps of the kernel fills', () => {
    const resolved = resolveApps({ modules: { queue: {} }, apps: { worker: { runtime: 'python', modules: ['queue'] } } });
    expect(configApps(createConfigStore({ apps: resolved }, []))).toEqual([
      { name: 'worker', runtime: 'python', path: 'apps/worker', modules: ['queue'], processes: [{ name: 'worker', command: 'python -m worker' }] },
    ]);
  });

  it('gives nothing for a config without section apps, so the service reads contracts/apps.json', () => {
    expect(configApps(createConfigStore({}, []))).toBeUndefined();
  });

  it('reads the count of a process from config section apps', () => {
    const resolved = resolveApps({ apps: { jobs: { runtime: 'python', path: 'apps/jobs', processes: { web: { command: 'jobs-web', count: 3 } } } } });
    const list = configApps(createConfigStore({ apps: resolved }, []));
    expect(list?.[0]?.processes.find((p) => p.name === 'web')?.count).toBe(3);
  });
});

describe('readApps', () => {
  it('names lw apps contract when the apps file is missing', async () => {
    const root = mkdtempSync(join(tmpdir(), 'lw-deploy-apps-'));
    await expect(readApps(root)).rejects.toMatchObject({ code: 'deploy.apps.missing', message: expect.stringContaining('run lw apps contract') });
  });
});

describe('serviceName', () => {
  it('names the default process after its app and every other process app-process', () => {
    expect([serviceName('api', 'api'), serviceName('processing', 'worker')]).toEqual(['api', 'processing-worker']);
  });
});

describe('appServices', () => {
  it('gives one service per process on the image of its app, with the env file of that process', () => {
    const services = appServices(apps, ['api', 'admin', 'processing'], own, 'production');
    expect(Object.keys(services).sort()).toEqual(['admin-serve', 'api', 'processing-control', 'processing-worker']);
    expect(services['processing-worker']).toEqual({ command: 'acme-worker', app: 'processing', process: 'worker', environment: env('processing', 'worker') });
    expect(services['admin-serve']).toEqual({ command: 'acme-admin serve', port: ADMIN_PORT, health: '/health', app: 'admin', process: 'serve', environment: env('admin', 'serve') });
    expect(services.api).toEqual({ ...own.api, app: 'api', process: 'api', environment: { [FORWARD_TARGETS_ENV]: FORWARD, ...env('api', 'api') } });
    const parsed = composeSettings.parse({ services }).services;
    expect(Object.keys(parsed).sort()).toEqual(Object.keys(services).sort());
    expect(parsed['processing-worker']?.process).toBe('worker');
  });

  it('gives each process service of a node app the address of each process service with a port on the Compose network', () => {
    const services = appServices(apps, ['api', 'admin', 'processing'], own, 'production');
    const targets = JSON.parse((services.api?.environment as Record<string, string>)[FORWARD_TARGETS_ENV] as string) as Record<string, string>;
    expect(targets).toEqual({ 'api.api': `http://api:${API_PORT}`, 'admin.serve': `http://admin-serve:${ADMIN_PORT}` });
    for (const name of ['admin-serve', 'processing-worker', 'processing-control']) expect(services[name]?.environment).not.toHaveProperty(FORWARD_TARGETS_ENV);
  });

  it('keeps an address that the target sets in the environment of a service', () => {
    const mine = { ...own, api: { ...own.api, environment: { [FORWARD_TARGETS_ENV]: '{}' } } };
    expect(appServices(apps, ['api', 'admin'], mine, 'production').api?.environment).toEqual({ [FORWARD_TARGETS_ENV]: '{}', LW_APP: 'api', LW_PROCESS: 'api' });
  });

  it('runs the image command for the default process that resolveApps of the kernel fills', () => {
    const resolved = resolveApps({ apps: { 'web-api': { runtime: 'node', path: 'apps/web-api' }, 'acme-jobs': { runtime: 'python', path: 'apps/jobs' } } });
    const fromContract = parseApps(JSON.stringify(appsContract(resolved)));
    for (const list of [resolved, fromContract]) {
      const services = appServices(list, ['web-api', 'acme-jobs'], { 'web-api': { port: API_PORT } }, 'production');
      expect(services['web-api']).toMatchObject({ port: API_PORT, app: 'web-api', process: 'web-api' });
      expect([services['web-api'], services['acme-jobs']]).toEqual([expect.not.objectContaining({ command: expect.anything() }), expect.not.objectContaining({ command: expect.anything() })]);
    }
  });

  it('keeps the command of a process named after its app that differs from the default entry', () => {
    const [api] = resolveApps({ apps: { api: { runtime: 'node', processes: { api: { command: 'node dist/main.js', port: true } } } } });
    expect(processesOf(api!)).toEqual([{ name: 'api', command: 'node dist/main.js', port: true }]);
  });

  it('runs the image command for an app with no processes', () => {
    const [bare] = parseApps('{"apps":{"acme-jobs":{"runtime":"python","path":"apps/jobs"}}}');
    expect(processesOf(bare!)).toEqual([{ name: 'acme-jobs', command: '' }]);
  });

  it('keeps a target service that no process names as it is', () => {
    const services = appServices(apps, ['processing'], { cron: { command: ['run-cron'] } }, 'production');
    expect(services.cron).toEqual({ command: ['run-cron'] });
  });

  it('refuses a process with a port that the target gives no port', () => {
    expect(() => appServices(apps, ['admin'], {}, 'production')).toThrow(
      expect.objectContaining({ code: 'deploy.target.config', context: { target: 'production', key: 'services.admin-serve.port' } }),
    );
  });

  it('gives only the processes of a subset, and only their addresses in the forward targets', () => {
    const [gateway] = resolveApps({ apps: { gateway: { runtime: 'node', processes: { gateway: { command: 'node main.js', port: true }, broker: { command: 'node broker.js', port: true } } } } });
    const services = appServices([gateway!], ['gateway'], { gateway: { port: API_PORT } }, 'production', { gateway: ['gateway'] });
    expect(Object.keys(services)).toEqual(['gateway']);
    expect((services.gateway?.environment as Record<string, string>)[FORWARD_TARGETS_ENV]).toBe(JSON.stringify({ 'gateway.gateway': `http://gateway:${API_PORT}` }));
  });

  it('refuses a target service of a process that the subset leaves out', () => {
    expect(() => appServices(apps, ['processing'], { 'processing-worker': { environment: {} } }, 'production', { processing: ['control'] })).toThrow(
      expect.objectContaining({ code: 'deploy.target.config', context: { target: 'production', key: 'services.processing-worker' } }),
    );
  });

  it('refuses a web app and an app that the section does not hold', () => {
    expect(() => appServices(apps, ['console'], own, 'production')).toThrow(expect.objectContaining({ code: 'deploy.apps.web', context: { target: 'production', app: 'console' } }));
    expect(() => appServices(apps, ['ghost'], own, 'production')).toThrow(expect.objectContaining({ code: 'deploy.apps.unknown', context: { target: 'production', app: 'ghost' } }));
  });
});

describe('appServices process copies and scale', () => {
  /** An app with a worker process of count 4 and a single-copy control process. */
  const counted = resolveApps({
    apps: { processing: { runtime: 'python', path: 'apps/processing', processes: { export: { command: 'acme-worker --lane export', count: 4 }, control: { command: 'acme-control' } } } },
  });

  it('renders a count-4 process as four services, each with its LW_REPLICA', () => {
    const services = appServices(counted, ['processing'], {}, 'production');
    expect(Object.keys(services).sort()).toEqual(['processing-control', 'processing-export-1', 'processing-export-2', 'processing-export-3', 'processing-export-4']);
    expect(services['processing-export-1']).toEqual({ command: 'acme-worker --lane export', app: 'processing', process: 'export', environment: { LW_APP: 'processing', LW_PROCESS: 'export', LW_REPLICA: '1' } });
    expect(services['processing-export-4']?.environment).toMatchObject({ LW_REPLICA: '4' });
  });

  it('gives a count-1 process one service with no LW_REPLICA, as lw dev does', () => {
    const services = appServices(counted, ['processing'], {}, 'production');
    expect(services['processing-control']).toEqual({ command: 'acme-control', app: 'processing', process: 'control', environment: { LW_APP: 'processing', LW_PROCESS: 'control' } });
    expect(services['processing-control']?.environment).not.toHaveProperty('LW_REPLICA');
  });

  it('refuses a port process with count over 1', () => {
    const portCounted = resolveApps({ apps: { api: { runtime: 'node', processes: { api: { command: 'node main.js', port: true, count: 2 } } } } });
    expect(() => appServices(portCounted, ['api'], { api: { port: API_PORT } }, 'production')).toThrow(
      expect.objectContaining({ code: 'deploy.target.config', context: { target: 'production', key: 'scale.api.api' } }),
    );
  });

  it('overrides the process count with the target scale', () => {
    const services = appServices(counted, ['processing'], {}, 'production', undefined, { 'processing.export': 6 });
    expect(Object.keys(services).filter((n) => n.startsWith('processing-export')).length).toBe(6);
  });

  it('deploys no copy of a process the scale sets to 0, and refuses a services entry that names it', () => {
    const services = appServices(counted, ['processing'], {}, 'production', undefined, { 'processing.export': 0 });
    expect(Object.keys(services).some((n) => n.startsWith('processing-export'))).toBe(false);
    expect(services['processing-control']).toBeDefined();
    expect(() => appServices(counted, ['processing'], { 'processing-export': { environment: {} } }, 'production', undefined, { 'processing.export': 0 })).toThrow(
      expect.objectContaining({ code: 'deploy.target.config', context: { target: 'production', key: 'services.processing-export' } }),
    );
  });

  it('refuses a scale key that names a process the target does not deploy', () => {
    expect(() => appServices(counted, ['processing'], {}, 'production', undefined, { 'processing.ghost': 2 })).toThrow(
      expect.objectContaining({ code: 'deploy.target.config', context: { target: 'production', key: 'scale.processing.ghost' } }),
    );
  });

  it('applies a base services entry to every copy and refuses an entry that names one copy', () => {
    const services = appServices(counted, ['processing'], { 'processing-export': { environment: { APP_FLAG: 'on' } } }, 'production');
    expect(services['processing-export-1']?.environment).toMatchObject({ APP_FLAG: 'on', LW_REPLICA: '1' });
    expect(services['processing-export-4']?.environment).toMatchObject({ APP_FLAG: 'on', LW_REPLICA: '4' });
    expect(() => appServices(counted, ['processing'], { 'processing-export-1': { environment: {} } }, 'production')).toThrow(
      expect.objectContaining({ code: 'deploy.target.config', context: { target: 'production', key: 'services.processing-export-1' } }),
    );
  });

  it('reads the same copies from the apps contract that lw apps contract writes', () => {
    const fromContract = parseApps(JSON.stringify(appsContract(counted)));
    const services = appServices(fromContract, ['processing'], {}, 'production');
    expect(Object.keys(services).filter((n) => n.startsWith('processing-export')).length).toBe(4);
  });
});
