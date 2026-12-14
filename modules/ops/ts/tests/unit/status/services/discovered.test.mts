import { createApp, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { opsConfig } from '../../../../src/config.mts';
import { FakeStatusProbe } from '../../../../src/drivers/status/fake.mts';
import { defineStatusProbe } from '../../../../src/status/services/adapters.mts';
import { discoverAccounts } from '../../../../src/status/services/discover.mts';
import { managerWithAccounts, planDiscovery, SecretRefProbe } from '../../../../src/status/services/discovered.mts';

const container = createApp({ providers: [], config: {} });
const found = discoverAccounts((name) =>
  name === 'gpu' ? { fleet: { drivers: { runpod: { apiKey: 'rp' }, vast: {} } } } : name === 'llm' ? { profiles: { openai: { driver: 'openai', keyRef: 'OPENAI_API_KEY' } } } : undefined,
);

describe('planDiscovery', () => {
  it('lets an explicit account win, takes skipped names out and holds back an incomplete account', () => {
    const plan = planDiscovery(found, ['openai/llm'], ['runpod/gpu']);
    expect(plan.overridden.map((a) => a.name)).toEqual(['openai/llm']);
    expect(plan.skipped.map((a) => a.name)).toEqual(['runpod/gpu']);
    expect(plan.incomplete.map((a) => a.name)).toEqual(['vast/gpu']);
    expect(plan.joined).toEqual([]);
  });
});

describe('managerWithAccounts', () => {
  it('probes the joined accounts and the project probes, and drops the skipped names', () => {
    const status = opsConfig.parse({ status: { drivers: { fake: {}, cloudflare: { token: 't' } } } }).status;
    const own = defineStatusProbe({ name: 'acme', capabilities: ['auth'], config: z.object({}), probe: async () => ({ ok: true, detail: 'ok' }) });
    const { joined } = planDiscovery(found, [], []);
    const manager = managerWithAccounts(status, joined, ['cloudflare'], container, async () => undefined, [own]);
    expect(manager.configured()).toEqual(['acme', 'fake', 'openai/llm', 'runpod/gpu']);
    manager.checkDrivers();
    expect(manager.driver('runpod/gpu').name).toBe('runpod');
    expect(manager.driver('acme').name).toBe('acme');
  });

  it('reads the key of a secret account from the store at each probe and names a missing key', async () => {
    const status = opsConfig.parse({}).status;
    const { joined } = planDiscovery(found, [], []);
    const manager = managerWithAccounts(status, joined, [], container, async () => undefined);
    const probe = manager.driver('openai/llm');
    expect(probe).toBeInstanceOf(SecretRefProbe);
    const err = await probe.probe().then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect(err).toMatchObject({ code: 'ops.status.auth', message: 'openai/llm: the secrets store has no value for OPENAI_API_KEY' });
  });
});

describe('SecretRefProbe', () => {
  it('builds the probe with the secret filled in and keeps its capabilities', async () => {
    const built: Array<Record<string, unknown>> = [];
    const probe = new SecretRefProbe('fake/x', { minBalance: 'MIN' }, (filled) => {
      built.push(filled);
      return new FakeStatusProbe({});
    }, async () => 'value-of-min');
    expect([...probe.capabilities]).toEqual(['auth', 'balance']);
    expect((await probe.probe()).ok).toBe(true);
    expect(built.at(-1)).toEqual({ minBalance: 'value-of-min' });
  });
});
