import { generateKeyPairSync } from 'node:crypto';
import { runContract } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { AwsStatusProbe } from '../../src/services/aws-drivers.mts';
import {
  AnthropicStatusProbe,
  AnticaptchaStatusProbe,
  BackblazeStatusProbe,
  CapsolverStatusProbe,
  GrizzlysmsStatusProbe,
  SmspoolStatusProbe,
  TwocaptchaStatusProbe,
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
  FalStatusProbe,
  HiggsfieldStatusProbe,
  NeonStatusProbe,
  ResendStatusProbe,
  TextverifiedStatusProbe,
  VoidmobStatusProbe,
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
  ['anthropic', AnthropicStatusProbe],
  ['backblaze', BackblazeStatusProbe],
  ['capsolver', CapsolverStatusProbe],
  ['2captcha', TwocaptchaStatusProbe],
  ['anticaptcha', AnticaptchaStatusProbe],
  ['smspool', SmspoolStatusProbe],
  ['grizzlysms', GrizzlysmsStatusProbe],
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
  ['neon', NeonStatusProbe],
  ['resend', ResendStatusProbe],
  ['fal', FalStatusProbe],
  ['higgsfield', HiggsfieldStatusProbe],
  ['textverified', TextverifiedStatusProbe],
  ['voidmob', VoidmobStatusProbe],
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

describe('status probe answers of the billing and captcha suppliers', () => {
  const on = (name: string, scenario: string, Probe: ProbeClass, config?: Record<string, unknown>) => probeOn(Probe, loadFixture('status', name), scenario, config).probe.probe();
  /** The anthropic fixture with the admin key alone: the scenario without its models request. */
  const adminOnly = (scenario: HttpFixture['scenarios'][string]) => {
    const fixture = loadFixture('status', 'anthropic');
    const { adminKey, maxMonthlySpend } = fixture.config;
    return probeOn(AnthropicStatusProbe, { ...fixture, scenarios: { only: scenario } }, 'only', { adminKey, maxMonthlySpend }).probe.probe();
  };

  it('keeps the anthropic reading when the admin key cannot read the cost report', async () => {
    expect(await on('anthropic', 'notAdmin', AnthropicStatusProbe)).toEqual({ ok: true, detail: 'key accepted; adminKey cannot read the cost report (it must be an Admin API key)' });
  });

  it('reads the anthropic spend with the admin key alone', async () => {
    const healthy = loadFixture('status', 'anthropic').scenarios.healthy ?? [];
    expect(await adminOnly(healthy.slice(1))).toEqual({ ok: true, quota: { used: 42.76, limit: 200, unit: 'USD' }, detail: '42.76 of 200 USD spent this month' });
  });

  it('reads a refused anthropic admin key alone as a rejected credential', async () => {
    const cost = loadFixture('status', 'anthropic').scenarios.notAdmin?.[1];
    if (!cost) throw new Error('the anthropic fixture lost its notAdmin cost exchange');
    await expect(adminOnly([{ ...cost, response: { status: 401, json: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } } }])).rejects.toMatchObject({ code: 'ops.status.auth' });
  });

  it('refuses an anthropic spend ceiling without an admin key', () => {
    expect(() => new AnthropicStatusProbe({ apiKey: 'sk-ant-sekret', maxMonthlySpend: 10 })).toThrow(/adminKey/);
  });

  it('refuses an anthropic config with no key at all', () => {
    expect(() => new AnthropicStatusProbe({})).toThrow(/adminKey/);
  });

  it('reads a backblaze transaction cap as not ok with the code', async () => {
    expect(await on('backblaze', 'low', BackblazeStatusProbe)).toEqual({ ok: false, detail: 'B2 refuses calls: transaction_cap_exceeded' });
  });

  it('reads another backblaze 403 as a rejected credential', async () => {
    await expect(on('backblaze', 'forbidden', BackblazeStatusProbe)).rejects.toMatchObject({ code: 'ops.status.auth' });
  });

  it('reads a capsolver denied key on HTTP 400 as a rejected credential', async () => {
    await expect(on('capsolver', 'deniedOn400', CapsolverStatusProbe)).rejects.toMatchObject({ code: 'ops.status.auth' });
  });

  it('reads a 2captcha error code that is not about the key as an HTTP error that names the code', async () => {
    await expect(on('2captcha', 'noMethod', TwocaptchaStatusProbe)).rejects.toMatchObject({ code: 'ops.status.http', message: '2captcha: getBalance answered ERROR_NO_SUCH_METHOD' });
  });

  it('reads the anti-captcha balance in USD against the minBalance floor', async () => {
    expect(await on('anticaptcha', 'low', AnticaptchaStatusProbe)).toEqual({ ok: false, balance: { minor: 120, currency: 'USD' }, detail: '1.20 USD left, below the floor of 5' });
  });

  it('reads the smspool balance string in USD', async () => {
    expect(await on('smspool', 'healthy', SmspoolStatusProbe)).toEqual({ ok: true, balance: { minor: 4250, currency: 'USD' }, detail: '42.50 USD left' });
  });

  it('reads the grizzlysms ACCESS_BALANCE line in the configured currency', async () => {
    const config = { ...loadFixture('status', 'grizzlysms').config, currency: 'EUR' };
    expect(await on('grizzlysms', 'healthy', GrizzlysmsStatusProbe, config)).toEqual({ ok: true, balance: { minor: 4250, currency: 'EUR' }, detail: '42.50 EUR left' });
  });

  it('reads a grizzlysms protocol word as an HTTP error, and the error never holds the key', async () => {
    const err = await on('grizzlysms', 'region', GrizzlysmsStatusProbe).then(
      () => undefined,
      (e: unknown) => e as { code: string; message: string; context: unknown },
    );
    expect(err).toMatchObject({ code: 'ops.status.http', message: 'grizzlysms: getBalance answered SERVICE_UNAVAILABLE_REGION' });
    expect(JSON.stringify({ message: err?.message, context: err?.context })).not.toContain('sekret');
  });
});

describe('status probe answers of neon, resend, textverified and gemini', () => {
  const on = (name: string, scenario: string, Probe: ProbeClass, config?: Record<string, unknown>) => probeOn(Probe, loadFixture('status', name), scenario, config).probe.probe();

  it('reads the neon project nearest to its quota', async () => {
    expect(await on('neon', 'low', NeonStatusProbe)).toEqual({
      ok: false,
      quota: { used: 97, limit: 100, unit: 'compute hours' },
      detail: '2 projects, project shiny-wind-028834 used 97 of 100 compute hours (97.0%), at or over the 85% ceiling',
    });
  });

  it('reads neon projects without a quota as a key check only', async () => {
    const fixture = loadFixture('status', 'neon');
    const healthy = fixture.scenarios.healthy ?? [];
    const noQuota = healthy.map((ex, i) => (i === 1 ? { ...ex, response: { ...ex.response, json: healthy[2]?.response.json } } : ex));
    const run = probeOn(NeonStatusProbe, { ...fixture, scenarios: { healthy: noQuota } }, 'healthy');
    expect(await run.probe.probe()).toEqual({ ok: true, detail: 'key accepted, 2 projects, no project sets a compute or active time quota' });
  });

  it('names each resend domain that is not verified', async () => {
    expect(await on('resend', 'low', ResendStatusProbe)).toEqual({ ok: false, detail: '1 of 2 domains not verified: news.example.com (temporary_failure)' });
  });

  it('reads a resend sending-only key as a rejected credential', async () => {
    await expect(on('resend', 'restricted', ResendStatusProbe)).rejects.toMatchObject({ code: 'ops.status.auth' });
  });

  it('keeps the textverified user name out of the reading', async () => {
    const r = await on('textverified', 'healthy', TextverifiedStatusProbe);
    expect(r).toEqual({ ok: true, balance: { minor: 123456, currency: 'USD' }, detail: '1234.56 USD left' });
    expect(JSON.stringify(r)).not.toContain('ops@example.com');
  });

  it('sends the gemini key in a header and never in the URL', async () => {
    const fixture = loadFixture('status', 'gemini');
    const http = replay(fixture);
    const urls: string[] = [];
    const fetch: HttpOptions['fetch'] = (url, init) => {
      urls.push(url);
      return http.fetch(url, init);
    };
    await new GeminiStatusProbe(configOf(fixture), optionsOf(fixture, fetch)).probe();
    expect(urls.filter((u) => u.includes(String(fixture.config.apiKey)))).toEqual([]);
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
