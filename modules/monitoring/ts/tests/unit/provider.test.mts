import { BootError, createApp } from '@launchwrighthq/kernel';
import { FakeSecretsDriver, secretsProvider } from '@launchwrighthq/secrets';
import { FakeSshClient } from '@launchwrighthq/deploy/testing';
import { describe, expect, it } from 'vitest';
import { ComposeSshStackTarget, type FakeStackTarget, MONITORING, MONITORING_TARGETS, monitoringProvider } from '../../src/index.mts';
import { fullConfig, SECRET_VALUES } from '../support/full-config.mts';

/** The BootError of createApp (config section checks) or of boot() (driver and render checks). */
async function bootError(config: Record<string, unknown>): Promise<BootError> {
  const err = await Promise.resolve()
    .then(() => createApp({ providers: [monitoringProvider], config: { monitoring: config }, env: 'production' }).boot())
    .then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

/** Boots with `config` and reads what the BootError names. */
async function bootFailure(config: Record<string, unknown>, key: string): Promise<{ key: unknown; namesKey: boolean; namesEnvFile: boolean }> {
  const err = await bootError(config);
  return { key: err.context.key, namesKey: err.message.includes(key), namesEnvFile: err.message.includes('.env.production') };
}

describe('monitoringProvider', () => {
  it('boots with the defaults and binds MONITORING', async () => {
    const app = createApp({ providers: [monitoringProvider], config: {} });
    await app.boot();
    const stack = app.get(MONITORING).render();
    expect(stack.project).toBe('monitoring');
    expect(app.bindings().find((b) => b.token === 'monitoring')?.boundBy).toBe('monitoring');
    await app.shutdown();
  });

  it.each([
    [{ glitchtip: { enabled: true, hostname: 'errors.example.com', postgres: { mode: 'external', url: { secret: 'DB' } } } }, 'monitoring.glitchtip.secretKey'],
    [{ glitchtip: { enabled: true, secretKey: { secret: 'K' }, postgres: { mode: 'external', url: { secret: 'DB' } } } }, 'monitoring.glitchtip.hostname'],
    [{ grafana: { enabled: true } }, 'monitoring.grafana.adminPassword'],
    [{ victoriametrics: { image: 'victoriametrics/victoria-metrics:latest' } }, 'monitoring.victoriametrics.image'],
    [{ victoriametrics: { image: 'victoriametrics/victoria-metrics' } }, 'monitoring.victoriametrics.image'],
    [{ victorialogs: { retention: '30 days' } }, 'monitoring.victorialogs.retention'],
    [{ alertmanager: { routes: [{ matchers: ['severity="critical"'], receiver: 'nobody' }] } }, 'monitoring.alertmanager.routes.0.receiver'],
    [{ alertmanager: { receivers: [{ name: 'ops' }] } }, 'monitoring.alertmanager.receivers.0'],
    [{ alertmanager: { receivers: [{ name: 'ops', telegram: { chatId: 1 } }] } }, 'monitoring.alertmanager.receivers.0.telegram.botToken'],
    [{ victoriametrics: { hostname: 'metrics.example.com' } }, 'monitoring.proxy.users'],
    [{ disk: { total: '10GiB' } }, 'monitoring.disk.total'],
    [{ victoriametrics: { enabled: false } }, 'monitoring.vmalert.enabled'],
  ])('a missing or bad component key fails boot with BootError that names the key (%#)', async (config, key) => {
    expect(await bootFailure(config, key)).toEqual({ key, namesKey: true, namesEnvFile: true });
  });

  it.each([
    [{ targets: { default: 'local' } }, 'monitoring.targets.drivers.local.dir'],
    [{ targets: { default: 'local', drivers: { local: { dir: 'relative/path' } } } }, 'monitoring.targets.drivers.local.dir'],
    [{ targets: { default: 'compose-ssh' } }, 'monitoring.targets.drivers.compose-ssh.host'],
    [{ targets: { default: 'compose-ssh', drivers: { 'compose-ssh': { host: 'ops-1' } } } }, 'monitoring.targets.drivers.compose-ssh.privateKey'],
    [{ targets: { default: 'compose-ssh', drivers: { 'compose-ssh': { host: 'ops-1', privateKey: 'k', dir: 'opt' } } } }, 'monitoring.targets.drivers.compose-ssh.dir'],
    [{ targets: { default: 'compose-ssh', drivers: { 'compose-ssh': { host: 'ops-1', privateKey: 'k', hostKeys: { 'ops-1': 'MD5:00' } } } } }, 'monitoring.targets.drivers.compose-ssh.hostKeys.ops-1'],
    [{ targets: { default: 'compose-ssh', drivers: { 'compose-ssh': { host: 'ops-1', privateKey: 'k', readyTimeoutMs: -1 } } } }, 'monitoring.targets.drivers.compose-ssh.readyTimeoutMs'],
    [{ targets: { default: 'nowhere' } }, 'monitoring.targets.default'],
  ])('a missing or bad target key fails boot with BootError that names the key (%#)', async (config, key) => {
    expect(await bootFailure(config, key)).toEqual({ key, namesKey: true, namesEnvFile: true });
  });

  it('a stack that does not render fails boot and names the key', async () => {
    const err = await bootError({ proxy: { users: [{ name: 'a', passwordHash: { secret: 'a.b' } }, { name: 'b', passwordHash: { secret: 'a_b' } }] }, victoriametrics: { hostname: 'metrics.example.com' } });
    expect(err.code).toBe('monitoring.render');
    expect(err.message).toContain('a.b and a_b both map to MON_A_B');
  });

  it('up reads each secret from the secrets module and hands the files and env to the target', async () => {
    const app = createApp({
      providers: [secretsProvider, monitoringProvider],
      config: { secrets: { default: 'fake', drivers: { fake: { values: SECRET_VALUES } } }, monitoring: { ...fullConfig(), targets: { default: 'fake' } } },
    });
    await app.boot();
    const r = await app.get(MONITORING).up();
    expect(r).toMatchObject({ target: 'fake', started: true });
    expect(JSON.stringify(r)).not.toContain('sekret');
    const target = app.get(MONITORING_TARGETS).driver('fake') as FakeStackTarget;
    expect(target.env.MON_MONITORING_TELEGRAM_TOKEN).toBe(SECRET_VALUES.MONITORING_TELEGRAM_TOKEN);
    expect(Object.keys(target.env)).toHaveLength(Object.keys(SECRET_VALUES).length);
    expect(target.files['compose.yml']).toContain('name: acme-monitoring');
    expect(new FakeSecretsDriver().name).toBe('fake');
    await app.shutdown();
  });

  it('up fails before the target when a secret is missing, and names the key', async () => {
    const values = { ...SECRET_VALUES };
    delete values.GLITCHTIP_SECRET_KEY;
    const app = createApp({
      providers: [secretsProvider, monitoringProvider],
      config: { secrets: { default: 'fake', drivers: { fake: { values } } }, monitoring: { ...fullConfig(), targets: { default: 'fake' } } },
    });
    await app.boot();
    await expect(app.get(MONITORING).up()).rejects.toMatchObject({ code: 'monitoring.secrets.missing', context: { keys: ['GLITCHTIP_SECRET_KEY'] } });
    expect((app.get(MONITORING_TARGETS).driver('fake') as FakeStackTarget).applied).toEqual([]);
  });

  it('up without the secrets module or without a target fails with a clear code', async () => {
    const app = createApp({ providers: [monitoringProvider], config: { monitoring: { ...fullConfig(), targets: { default: 'fake' } } } });
    await app.boot();
    await expect(app.get(MONITORING).up()).rejects.toMatchObject({ code: 'monitoring.secrets.unavailable' });
    const bare = createApp({ providers: [monitoringProvider], config: {} });
    await bare.boot();
    await expect(bare.get(MONITORING).up()).rejects.toMatchObject({ code: 'monitoring.target.unset' });
  });

  it('registers compose-ssh from the deploy module and hands the stack to the box over SSH', async () => {
    const ssh = new FakeSshClient(['ops-1.example.ts.net']);
    const app = createApp({
      providers: [secretsProvider, monitoringProvider],
      config: {
        secrets: { default: 'fake', drivers: { fake: { values: SECRET_VALUES } } },
        monitoring: { ...fullConfig(), targets: { default: 'compose-ssh', drivers: { 'compose-ssh': { host: 'ops-1.example.ts.net', privateKey: 'not-a-real-key' } } } },
      },
    });
    await app.boot();
    expect(app.get(MONITORING_TARGETS).driver('compose-ssh')).toBeInstanceOf(ComposeSshStackTarget);
    app.get(MONITORING_TARGETS).extend('compose-ssh', (cfg) => new ComposeSshStackTarget(cfg, { ssh }));
    const r = await app.get(MONITORING).up();
    expect(r).toMatchObject({ target: 'compose-ssh', location: 'ops-1.example.ts.net:/opt/monitoring', started: true });
    expect(JSON.stringify(r)).not.toContain('sekret');
    const host = ssh.host('ops-1.example.ts.net');
    expect(host.files.get('/opt/monitoring/compose.yml')).toContain('name: acme-monitoring');
    expect(host.files.get('/opt/monitoring/.env')).toContain(`MON_GRAFANA_ADMIN_PASSWORD='${SECRET_VALUES.GRAFANA_ADMIN_PASSWORD}'`);
    expect(host.stacks.get('acme-monitoring')).toBe('/opt/monitoring');
    expect(host.commands.join('\n')).not.toContain('sekret');
    await app.shutdown();
  });

  it('the deploy module can add a target with extend()', async () => {
    const app = createApp({ providers: [monitoringProvider], config: {} });
    await app.boot();
    const applied: string[] = [];
    app.get(MONITORING_TARGETS).extend('compose-ssh', () => ({
      name: 'compose-ssh',
      specVersion: '1',
      capabilities: new Set(['start']),
      supports: (c: string) => c === 'start',
      apply: async (b) => {
        applied.push(b.project);
        return { target: 'compose-ssh', location: 'ops-1:/opt/monitoring', files: Object.keys(b.files).sort(), started: true, detail: 'ok' };
      },
    }));
    const r = await app.get(MONITORING).up('compose-ssh');
    expect(r.location).toBe('ops-1:/opt/monitoring');
    expect(applied).toEqual(['monitoring']);
  });
});
