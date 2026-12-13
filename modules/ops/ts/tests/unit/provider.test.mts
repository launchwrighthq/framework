import { BootError, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { type FakeAlertSink, FakeStatusProbe, OPS_ALERT_SINKS, OPS_ALERTS, OPS_COST, OPS_MONITOR, OPS_STATUS, opsProvider } from '../../src/index.mts';

async function bootError(config: Record<string, unknown>): Promise<BootError> {
  const app = createApp({ providers: [opsProvider], config: { ops: config }, env: 'production' });
  const err = await app.boot().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

describe('opsProvider', () => {
  it('boots with the defaults: fake probe, fake cost source, log alerts', async () => {
    const app = createApp({ providers: [opsProvider], config: {} });
    await app.boot();
    expect(app.get(OPS_STATUS).driver().name).toBe('fake');
    expect(app.get(OPS_COST).driver().name).toBe('fake');
    expect(app.get(OPS_ALERT_SINKS).driver().name).toBe('log');
    expect(await app.get(OPS_MONITOR).check()).toEqual([]);
    await app.shutdown();
  });

  it.each([
    [{ status: { drivers: { runpod: {} } } }, 'ops.status.drivers.runpod.apiKey'],
    [{ status: { drivers: { mailgun: { apiKey: 'k', region: 'ap' } } } }, 'ops.status.drivers.mailgun.region'],
    [{ status: { drivers: { contabo: { clientId: 'c', clientSecret: 's', username: 'u' } } } }, 'ops.status.drivers.contabo.password'],
    [{ status: { drivers: { aws: { accessKeyId: 'AKIA' } } } }, 'ops.status.drivers.aws.secretAccessKey'],
    [{ status: { drivers: { cloudflare: { token: 'cfat_x' } } } }, 'ops.status.drivers.cloudflare.accountId'],
    [{ status: { drivers: { pingdom: {} } } }, 'ops.status.drivers.pingdom'],
    [{ cost: { drivers: { contabo: { clientId: 'c', clientSecret: 's', username: 'u', password: 'p' } } } }, 'ops.cost.drivers.contabo.prices'],
    [{ cost: { drivers: { static: { items: [] } } } }, 'ops.cost.drivers.static.items'],
    [{ alerts: { default: 'slack' } }, 'ops.alerts.default'],
  ])('a missing or bad key fails boot with BootError that names the key (%#)', async (config, key) => {
    const err = await bootError(config);
    expect(err.context.key).toBe(key);
    expect(err.message).toContain(key);
    expect(err.message).toContain('.env.production');
  });

  it.each([
    [{ status: { drivers: { fake: { intervalMs: 60_000 } } } }, 'ops.status.drivers.fake.intervalMs'],
    [{ status: { drivers: { fake: { warnBelow: 10, criticalBelow: 30 } } } }, 'ops.status.drivers.fake.criticalBelow'],
    [{ status: { accounts: [{ driver: 'fake', label: 'a', minBalance: 5, criticalBelow: 8 }] } }, 'ops.status.accounts.0.criticalBelow'],
  ])('refuses a probe interval under 5 minutes or a critical floor above the warn floor (%#)', (config, key) => {
    // The config schema refuses these keys when the app is made, before boot.
    expect(() => createApp({ providers: [opsProvider], config: { ops: config }, env: 'production' })).toThrow(`key "${key}" is invalid`);
  });

  it('the monitor probes every configured supplier and alerts once per window through the log sink', async () => {
    const lines: string[] = [];
    const app = createApp({
      providers: [opsProvider],
      config: { ops: { status: { drivers: { fake: {} } } } },
      logger: jsonLogger({ write: (l) => lines.push(l) }),
    });
    await app.boot();
    (app.get(OPS_STATUS).driver('fake') as FakeStatusProbe).scenario = 'low';
    const [first] = await app.get(OPS_MONITOR).check();
    expect(first).toMatchObject({ supplier: 'fake', ok: false, balance: { minor: 1250, currency: 'USD' }, alerted: true });
    expect((await app.get(OPS_MONITOR).check())[0]?.alerted).toBe(false);
    const alerts = lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((l) => l.msg === 'ops alert');
    expect(alerts).toEqual([
      expect.objectContaining({ level: 'warn', module: 'ops', key: 'ops.status.fake', severity: 'warning', suppressed: 0 }),
    ]);
    await app.shutdown();
  });

  it('a failing probe alerts by error class, and a recovered supplier clears its key', async () => {
    const app = createApp({ providers: [opsProvider], config: { ops: { status: { drivers: { fake: {}, vast: { apiKey: 'k' } } }, alerts: { default: 'fake' } } } });
    await app.boot();
    const vast = new FakeStatusProbe({ scenario: 'broken' });
    app.get(OPS_STATUS).extend('vast', () => vast);
    (app.get(OPS_STATUS).driver('fake') as FakeStatusProbe).scenario = 'refused';
    const monitor = app.get(OPS_MONITOR);
    const results = await monitor.check();
    expect(results.map((r) => [r.supplier, r.ok, r.error])).toEqual([
      ['fake', false, 'ops.status.auth'],
      ['vast', false, 'ops.status.read'],
    ]);
    const sink = app.get(OPS_ALERT_SINKS).driver() as FakeAlertSink;
    expect(sink.delivered.map((a) => [a.key, a.severity])).toEqual([
      ['ops.status.fake', 'critical'],
      ['ops.status.vast', 'warning'],
    ]);
    vast.scenario = 'healthy';
    await monitor.check();
    vast.scenario = 'broken';
    await monitor.check();
    expect(sink.delivered.filter((a) => a.key === 'ops.status.vast')).toHaveLength(2);
    await app.shutdown();
  });

  it('probes two accounts of one supplier as two probes', async () => {
    const app = createApp({
      providers: [opsProvider],
      config: { ops: { status: { accounts: [{ driver: 'fake', label: 'tenant-a' }, { driver: 'fake', label: 'tenant-b', scenario: 'low' }] }, alerts: { default: 'fake' } } },
    });
    await app.boot();
    expect(app.get(OPS_STATUS).configured()).toEqual(['fake/tenant-a', 'fake/tenant-b']);
    const results = await app.get(OPS_MONITOR).check();
    expect(results.map((r) => [r.supplier, r.ok])).toEqual([
      ['fake/tenant-a', true],
      ['fake/tenant-b', false],
    ]);
    expect((app.get(OPS_ALERT_SINKS).driver() as FakeAlertSink).delivered.map((a) => a.key)).toEqual(['ops.status.fake/tenant-b']);
    await app.shutdown();
  });

  it('fails boot with the account named when its driver is unknown', async () => {
    const err = await bootError({ status: { accounts: [{ driver: 'pingdom', label: 'main' }] } });
    expect(err.message).toContain('pingdom/main');
  });

  it('fails boot with kernel.driver.local for the memory alert store in a deployed env without db', async () => {
    const kernel = { deployedEnvs: ['production'], allowLocalDrivers: ['ops.status.fake', 'ops.cost.fake', 'ops.alerts.log'] };
    const app = createApp({ providers: [opsProvider], config: { kernel }, env: 'production', logger: jsonLogger({ write: () => undefined }) });
    await expect(app.boot()).rejects.toMatchObject({ code: 'kernel.driver.local', context: { module: 'ops', key: 'ops.alerts', envFile: '.env.production' } });
    const allowed = createApp({ providers: [opsProvider], config: { kernel: { ...kernel, allowLocalDrivers: [...kernel.allowLocalDrivers, 'ops.alert-store.memory'] } }, env: 'production' });
    await allowed.boot();
    await allowed.shutdown();
  });

  it('fails boot when one account is named twice', async () => {
    const app = createApp({ providers: [opsProvider], config: { ops: { status: { accounts: [{ driver: 'fake', label: 'a' }, { driver: 'fake', label: 'a' }] } } } });
    await expect(app.boot()).rejects.toThrow(/"fake\/a" twice/);
  });

  it('a broken alert channel shows in the result and does not hide the reading', async () => {
    const app = createApp({ providers: [opsProvider], config: { ops: { status: { drivers: { fake: { scenario: 'low' } } }, alerts: { default: 'fake' } } } });
    await app.boot();
    (app.get(OPS_ALERT_SINKS).driver() as FakeAlertSink).failing = true;
    const [r] = await app.get(OPS_MONITOR).check();
    expect(r).toMatchObject({ ok: false, alerted: false, alertError: 'fake: the channel is down' });
    await expect(app.get(OPS_ALERTS).raise({ key: 'x', severity: 'info', message: 'm' })).rejects.toMatchObject({ code: 'ops.alerts.deliver' });
    await app.shutdown();
  });
});
