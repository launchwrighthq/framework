import { generateKeyPairSync } from 'node:crypto';
import { runContract } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { AwsStatusProbe } from '../../src/services/aws-drivers.mts';
import {
  BunnyStatusProbe,
  CloudflareStatusProbe,
  ContaboStatusProbe,
  DataimpulseStatusProbe,
  DatadogStatusProbe,
  DeepseekStatusProbe,
  DigitaloceanStatusProbe,
  ElevenlabsStatusProbe,
  FakeStatusProbe,
  type FakeStatusScenario,
  GeminiStatusProbe,
  type HttpOptions,
  HetznerS3StatusProbe,
  HetznerStatusProbe,
  IproyalStatusProbe,
  MailgunStatusProbe,
  OpenaiStatusProbe,
  OpenrouterStatusProbe,
  RedisCloudStatusProbe,
  RunpodStatusProbe,
  type StatusProbe,
  type StatusReading,
  VastStatusProbe,
  WebshareStatusProbe,
} from '../../src/index.mts';
import { statusContract } from '../../src/testing/index.mts';
import { loadAwsFixture, stubCostExplorer } from '../support/aws-stub.mts';
import { type HttpFixture, loadFixture, replay } from '../support/replay.mts';

runContract(
  statusContract({ arrange: (d, s) => void ((d as FakeStatusProbe).scenario = s as FakeStatusScenario), healthy: { balance: { minor: 10000, currency: 'USD' } } }),
  () => new FakeStatusProbe(),
);

type ProbeClass = new (cfg: Record<string, unknown>, opts: HttpOptions) => StatusProbe;

/** The gemini fixture signs a service-account assertion, so the test makes the RSA key. */
const SERVICE_KEY = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey;

const HTTP: Array<[string, ProbeClass]> = [
  ['runpod', RunpodStatusProbe],
  ['vast', VastStatusProbe],
  ['hetzner', HetznerStatusProbe],
  ['digitalocean', DigitaloceanStatusProbe],
  ['contabo', ContaboStatusProbe],
  ['cloudflare', CloudflareStatusProbe],
  ['bunny', BunnyStatusProbe],
  ['mailgun', MailgunStatusProbe],
  ['webshare', WebshareStatusProbe],
  ['dataimpulse', DataimpulseStatusProbe],
  ['iproyal', IproyalStatusProbe],
  ['datadog', DatadogStatusProbe],
  ['deepseek', DeepseekStatusProbe],
  ['elevenlabs', ElevenlabsStatusProbe],
  ['gemini', GeminiStatusProbe],
  ['hetzner-s3', HetznerS3StatusProbe],
  ['openai', OpenaiStatusProbe],
  ['openrouter', OpenrouterStatusProbe],
  ['redis-cloud', RedisCloudStatusProbe],
];

function configOf(fixture: HttpFixture): Record<string, unknown> {
  return fixture.supplier === 'gemini' ? { ...fixture.config, privateKey: SERVICE_KEY } : fixture.config;
}

function optionsOf(fixture: HttpFixture, fetch: HttpOptions['fetch']): HttpOptions {
  return { fetch, ...(fixture.now === undefined ? {} : { now: () => new Date(fixture.now as string) }) };
}

/** Builds the probe of a fixture on one scenario. */
function probeOn(Probe: ProbeClass, fixture: HttpFixture, scenario: string, config = configOf(fixture)): { probe: StatusProbe; remaining(): number } {
  const http = replay(fixture, scenario);
  return { probe: new Probe(config, optionsOf(fixture, http.fetch)), remaining: http.remaining };
}

for (const [name, Probe] of HTTP) {
  const fixture = loadFixture('status', name);
  const handles = new WeakMap<StatusProbe, ReturnType<typeof replay>>();
  describe(`status probe ${name}`, () => {
    runContract(
      statusContract({
        arrange: (d, s) => handles.get(d)?.use(s),
        healthy: fixture.expected?.healthy as Pick<StatusReading, 'balance' | 'quota'> | undefined,
        needsPerson: 'low' in fixture.scenarios,
      }),
      () => {
        const http = replay(fixture);
        const d = new Probe(configOf(fixture), optionsOf(fixture, http.fetch));
        handles.set(d, http);
        return d;
      },
    );

    it('sends every request of each scenario and no more', async () => {
      for (const s of Object.keys(fixture.scenarios)) {
        const run = probeOn(Probe, fixture, s);
        await run.probe.probe().then(
          () => undefined,
          () => undefined,
        );
        expect(run.remaining(), `${name} ${s}`).toBe(0);
      }
    });
  });
}

/** The answers of the new probes beyond the contract scenarios. */
describe('status probe answers beyond the contract', () => {
  const on = (name: string, scenario: string, Probe: ProbeClass, config?: Record<string, unknown>) => probeOn(Probe, loadFixture('status', name), scenario, config).probe.probe();

  it('reads a datadog valid false answer as a rejected credential', async () => {
    await expect(on('datadog', 'invalid', DatadogStatusProbe)).rejects.toMatchObject({ code: 'ops.status.auth' });
  });

  it('reads a deepseek balance that is not available as not ok', async () => {
    expect(await on('deepseek', 'unavailable', DeepseekStatusProbe)).toMatchObject({ ok: false, balance: { minor: 15000, currency: 'USD' } });
  });

  it('reads an unpaid elevenlabs subscription as not ok before the allowance', async () => {
    expect(await on('elevenlabs', 'unpaid', ElevenlabsStatusProbe)).toEqual({ ok: false, detail: 'subscription creator is past_due' });
  });

  it('reads gemini billing that is off on the project as not ok', async () => {
    expect(await on('gemini', 'low', GeminiStatusProbe)).toEqual({ ok: false, detail: 'billing is off on project lw-example, so the API stops answering' });
  });

  it('keeps the gemini reading when the billing account is not readable', async () => {
    expect(await on('gemini', 'forbidden', GeminiStatusProbe)).toMatchObject({ ok: true, detail: expect.stringContaining('needs billing.accounts.get') as unknown });
  });

  it('reads a refused gemini service account assertion as a rejected credential', async () => {
    await expect(on('gemini', 'assertion', GeminiStatusProbe)).rejects.toMatchObject({ code: 'ops.status.auth' });
  });

  it('reads gemini with no service account as a key check only', async () => {
    const fixture = loadFixture('status', 'gemini');
    const { apiKey } = fixture.config;
    const first = { ...fixture, scenarios: { healthy: fixture.scenarios.healthy?.slice(0, 1) ?? [] } };
    expect(await probeOn(GeminiStatusProbe, first, 'healthy', { apiKey }).probe.probe()).toEqual({ ok: true, detail: 'key accepted; billing not read (set projectId, clientEmail and privateKey)' });
  });

  it('keeps the openai reading when the admin key cannot read costs', async () => {
    expect(await on('openai', 'notAdmin', OpenaiStatusProbe)).toEqual({ ok: true, detail: 'key accepted; adminKey cannot read organization costs (it must be an admin key)' });
  });

  it('refuses an openai spend ceiling without an admin key', () => {
    expect(() => new OpenaiStatusProbe({ apiKey: 'sk-sekret', maxMonthlySpend: 10 })).toThrow(/adminKey/);
  });

  it('falls back to the openrouter key cap when credits need a management key', async () => {
    expect(await on('openrouter', 'keyCap', OpenrouterStatusProbe)).toMatchObject({ ok: false, balance: { minor: 500, currency: 'USD' } });
  });

  it('reads a redis cloud subscription in error as not ok', async () => {
    expect(await on('redis-cloud', 'error', RedisCloudStatusProbe)).toMatchObject({ ok: false, detail: expect.stringContaining('subscription lw-cache is error') as unknown });
  });

  it('reads dataimpulse traffic left in GB, and the detail never names the login', async () => {
    const r = await on('dataimpulse', 'healthy', DataimpulseStatusProbe);
    expect(r).toEqual({ ok: true, quota: { used: 4, limit: 10, unit: 'GB' }, detail: '6 GB traffic left of 10 GB' });
    expect(JSON.stringify(r)).not.toContain('lw-login');
  });

  it('reads dataimpulse traffic under the minTraffic floor as not ok', async () => {
    expect(await on('dataimpulse', 'low', DataimpulseStatusProbe)).toEqual({
      ok: false,
      quota: { used: 9.5, limit: 10, unit: 'GB' },
      detail: '0.5 GB traffic left of 10 GB, under the 2 GB minTraffic floor',
    });
  });

  it('refuses a dataimpulse config without a password', () => {
    expect(() => new DataimpulseStatusProbe({ login: 'lw-login-sekret' })).toThrow(/password/);
  });

  it('reads the iproyal account balance in USD, and the detail never names the key', async () => {
    const r = await on('iproyal', 'healthy', IproyalStatusProbe);
    expect(r).toEqual({ ok: true, balance: { minor: 1250, currency: 'USD' }, detail: '12.50 USD left' });
    expect(JSON.stringify(r)).not.toContain('ipr-sekret');
  });

  it('reads an iproyal balance under the minBalance floor as not ok', async () => {
    const config = { ...loadFixture('status', 'iproyal').config, minBalance: 20 };
    expect(await on('iproyal', 'healthy', IproyalStatusProbe, config)).toEqual({
      ok: false,
      balance: { minor: 1250, currency: 'USD' },
      detail: '12.50 USD left, below the floor of 20',
    });
  });

  it('refuses an iproyal config without an apiKey', () => {
    expect(() => new IproyalStatusProbe({ minBalance: 5 })).toThrow(/apiKey/);
  });

  it('reads a redis cloud card that expires inside the window as not ok', async () => {
    expect(await on('redis-cloud', 'low', RedisCloudStatusProbe)).toEqual({ ok: false, detail: '2 subscriptions active, card ending 4242 expires in 19 days' });
  });
});

const aws = loadAwsFixture('status');
const awsStubs = new WeakMap<StatusProbe, ReturnType<typeof stubCostExplorer>>();
describe('status probe aws', () => {
  runContract(
    statusContract({ arrange: (d, s) => awsStubs.get(d)?.use(s), healthy: aws.expected?.healthy as Pick<StatusReading, 'quota'> }),
    () => {
      const client = stubCostExplorer(aws);
      const d = new AwsStatusProbe(aws.config, { client, now: () => new Date(aws.now) });
      awsStubs.set(d, client);
      return d;
    },
  );

  it('without a budget reads the month to date and has no quota capability', async () => {
    const client = stubCostExplorer(aws);
    const cfg = Object.fromEntries(Object.entries(aws.config).filter(([k]) => k !== 'monthlyBudget'));
    const d = new AwsStatusProbe(cfg, { client, now: () => new Date(aws.now) });
    expect(d.supports('quota')).toBe(false);
    expect(await d.probe()).toEqual({ ok: true, detail: '187.43 USD month to date' });
  });

  it('a throttled Cost Explorer rejects with ops.status.unavailable', async () => {
    const client = stubCostExplorer({ ...aws, scenarios: { healthy: { error: { name: 'LimitExceededException', status: 400, message: 'slow down' } } } });
    const d = new AwsStatusProbe(aws.config, { client, now: () => new Date(aws.now) });
    await expect(d.probe()).rejects.toMatchObject({ code: 'ops.status.unavailable' });
  });

  it('half an access key pair fails with the missing key named', () => {
    expect(() => new AwsStatusProbe({ accessKeyId: 'AKIAIOSFODNN7EXAMPLE' }, { client: stubCostExplorer(aws) })).toThrow(/secretAccessKey/);
  });
});
