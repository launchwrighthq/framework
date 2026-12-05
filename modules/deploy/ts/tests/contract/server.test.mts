import { runContract } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { AwsServerProvider, type Ec2Like } from '../../src/services/aws-drivers.mts';
import {
  ContaboServerProvider,
  DigitaloceanServerProvider,
  FakeServerProvider,
  HetznerServerProvider,
  type HttpOptions,
  type ServerProvider,
} from '../../src/index.mts';
import { CONTRACT_SPEC, serverContract } from '../../src/testing/index.mts';
import { loadSdkFixture, stubSdk } from '../support/aws-stub.mts';
import { loadFixture, replay } from '../support/replay.mts';

describe('fake server provider, hourly', () => {
  runContract(
    serverContract({
      existing: '1',
      missing: '999',
      async arrange(d, s) {
        const fake = d as FakeServerProvider;
        if (s === 'refused') fake.refuse = true;
        if (s === 'list') {
          await fake.create(CONTRACT_SPEC);
          await fake.create({ ...CONTRACT_SPEC, name: 'other', labels: { 'lw-project': 'app', 'lw-pool': 'base' } });
        }
        if (s === 'status' || s === 'destroy' || s === 'cancel') await fake.create(CONTRACT_SPEC);
      },
    }),
    () => new FakeServerProvider(),
  );
});

describe('fake server provider, monthly', () => {
  runContract(
    serverContract({
      existing: '1',
      missing: '999',
      async arrange(d, s) {
        const fake = d as FakeServerProvider;
        if (s === 'refused') fake.refuse = true;
        if (s === 'status' || s === 'destroy' || s === 'cancel' || s === 'list') await fake.create(CONTRACT_SPEC);
      },
    }),
    () => new FakeServerProvider({ billing: 'monthly' }),
  );
});

type ProviderClass = new (cfg: Record<string, unknown>, opts: HttpOptions & { requestId?: () => string; now?: () => Date }) => ServerProvider;

const HTTP: Array<[string, ProviderClass]> = [
  ['hetzner', HetznerServerProvider],
  ['digitalocean', DigitaloceanServerProvider],
  ['contabo', ContaboServerProvider],
];

for (const [name, Provider] of HTTP) {
  const fixture = loadFixture('server', name);
  const handles = new WeakMap<ServerProvider, ReturnType<typeof replay>>();
  const make = (scenario: string) => {
    const http = replay(fixture, scenario);
    const d = new Provider(fixture.config, { fetch: http.fetch, requestId: () => 'req-1', now: () => new Date('2026-11-11T12:00:00Z') });
    handles.set(d, http);
    return { d, http };
  };
  describe(`server provider ${name}`, () => {
    runContract(
      serverContract({
        ...(fixture.spec ? { spec: fixture.spec } : {}),
        existing: fixture.existing as string,
        missing: fixture.missing as string,
        arrange: (d, s) => handles.get(d)?.use(s),
      }),
      () => make('create').d,
    );

    it('sends every request of each scenario and no more', async () => {
      const spec = fixture.spec ?? CONTRACT_SPEC;
      const calls: Record<string, (d: ServerProvider) => Promise<unknown>> = {
        create: (d) => d.create(spec),
        list: (d) => d.list(spec.labels),
        status: (d) => d.status(fixture.existing as string),
        destroy: (d) => d.destroy(fixture.existing as string),
        cancel: (d) => (d.cancel ? d.cancel(fixture.existing as string) : Promise.resolve()),
        refused: (d) => d.list(),
        missing: (d) => d.status(fixture.missing as string),
      };
      for (const [s, call] of Object.entries(calls)) {
        const { d, http } = make(s);
        await call(d).then(
          () => undefined,
          () => undefined,
        );
        expect(http.remaining(), `${name} ${s}`).toBe(0);
      }
    });
  });
}

describe('server provider hetzner, refusals', () => {
  it('no capacity for a type rejects with deploy.server.refused and the provider message', async () => {
    const fixture = loadFixture('server', 'hetzner');
    const d = new HetznerServerProvider(fixture.config, { fetch: replay(fixture, 'capacity').fetch });
    await expect(d.create(CONTRACT_SPEC)).rejects.toMatchObject({ code: 'deploy.server.refused', context: { detail: 'server type cx22 is unavailable in this location' } });
  });
});

describe('server provider contabo, cancel only', () => {
  it('destroy throws deploy.server.destroy-unsupported that names cancel, and sends no request', async () => {
    const fixture = loadFixture('server', 'contabo');
    const http = replay(fixture, 'destroy');
    const d = new ContaboServerProvider(fixture.config, { fetch: http.fetch });
    await expect(d.destroy('202611')).rejects.toMatchObject({ code: 'deploy.server.destroy-unsupported', context: { use: 'cancel' } });
    await expect(d.destroy('202611')).rejects.toThrow(/cancel/);
    expect(d.supports('destroy')).toBe(false);
    expect(d.billing).toBe('monthly');
  });

  it('a server past its cancel date reads cancelled', async () => {
    const fixture = loadFixture('server', 'contabo');
    const d = new ContaboServerProvider(fixture.config, { fetch: replay(fixture, 'status').fetch, now: () => new Date('2027-01-01T00:00:00Z') });
    const cancelled = { ...fixture, scenarios: { s: [fixture.scenarios.status![0]!, { ...fixture.scenarios.status![1]!, response: { status: 200, json: { data: [{ instanceId: 202611, displayName: 'app-base-1', status: 'running', cancelDate: '2026-12-01' }] } } }] } };
    const d2 = new ContaboServerProvider(fixture.config, { fetch: replay(cancelled, 's').fetch, now: () => new Date('2027-01-01T00:00:00Z') });
    expect((await d2.status('202611')).state).toBe('cancelled');
    expect((await d.status('202611')).state).toBe('running');
  });
});

describe('server provider aws (stubbed EC2 SDK)', () => {
  const fixture = loadSdkFixture('server', 'aws');
  const stubs = new WeakMap<ServerProvider, ReturnType<typeof stubSdk>>();
  runContract(
    serverContract({
      spec: fixture.spec!,
      existing: fixture.existing!,
      missing: fixture.missing!,
      arrange: (d, s) => stubs.get(d)?.use(s),
    }),
    () => {
      const client = stubSdk(fixture, 'create');
      const d = new AwsServerProvider(fixture.config, { client: client as unknown as Ec2Like });
      stubs.set(d, client);
      return d;
    },
  );

  it('half an access key pair fails with the missing key named', () => {
    expect(() => new AwsServerProvider({ region: 'eu-west-1', accessKeyId: 'AKIA' }, { client: stubSdk(fixture, 'create') as unknown as Ec2Like })).toThrow(/secretAccessKey/);
  });
});
