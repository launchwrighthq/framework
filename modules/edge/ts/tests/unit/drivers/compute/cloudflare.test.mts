import { describe, expect, it } from 'vitest';
import type { ComputeDriver } from '../../../../src/index.mts';
import { cloudflareDrivers } from '../../../../src/services/cloudflare-drivers.mts';
import { readReplayFile, replayFetch } from '../../../../src/testing/index.mts';
import { CLOUDFLARE, recorded } from '../../../support/providers.mts';

const NO_ZONE = { apiToken: CLOUDFLARE.apiToken, accountId: CLOUDFLARE.accountId };
const BUNDLE = { name: 'lw-edge', code: 'export default {};\n' };

function driver(caseName: string, cfg: Record<string, unknown> = NO_ZONE) {
  const file = readReplayFile(recorded('cloudflare', 'compute-workers-dev'));
  const replay = replayFetch(file.cases[caseName] ?? [], caseName);
  const factory = cloudflareDrivers.compute;
  if (factory === undefined) throw new Error('cloudflare has no compute driver');
  return { d: factory(cfg, { fetch: replay.fetch }) as ComputeDriver, replay };
}

describe('CloudflareComputeDriver', () => {
  it('deploys a script with no zone in the config', async () => {
    const { d, replay } = driver('deploy without a zone uploads the script');
    expect(await d.deploy(BUNDLE)).toEqual({ name: 'lw-edge', version: 'ea95132c15732412d22c1476fa83f27a' });
    replay.assertDone();
  });

  it('refuses to read routes when the config has no zone', async () => {
    const { d } = driver('no exchange');
    await expect(d.read({ name: 'lw-edge', routes: ['app.example.test/*'] })).rejects.toMatchObject({ code: 'edge.config.missing', context: { key: 'zoneId' } });
  });

  it('turns on the workers.dev route and gives its URL', async () => {
    const { d, replay } = driver('deploy turns on the workers.dev route and gives its URL');
    const out = await d.deploy({ ...BUNDLE, workersDev: true });
    expect(out.url).toBe('https://lw-edge.example-team.workers.dev');
    replay.assertDone();
  });

  it('turns off the workers.dev route and gives no URL', async () => {
    const { d, replay } = driver('deploy turns off the workers.dev route');
    const out = await d.deploy({ ...BUNDLE, workersDev: false });
    expect(out.url).toBeUndefined();
    replay.assertDone();
  });
});

describe('CloudflareComputeDriver cron triggers and KV bindings', () => {
  function triggers(caseName: string) {
    const file = readReplayFile(recorded('cloudflare', 'compute-triggers'));
    const replay = replayFetch(file.cases[caseName] ?? [], caseName);
    const factory = cloudflareDrivers.compute;
    if (factory === undefined) throw new Error('cloudflare has no compute driver');
    return { d: factory(NO_ZONE, { fetch: replay.fetch }) as ComputeDriver, replay };
  }

  it('creates a missing KV namespace, binds it, and sets the cron triggers after the upload', async () => {
    const { d, replay } = triggers('deploy creates the KV namespace, binds it and sets the cron triggers');
    const out = await d.deploy({ ...BUNDLE, kvNamespaces: { STATUS_KV: 'lw-edge-status' }, crons: ['* * * * *'] });
    expect(out).toEqual({ name: 'lw-edge', version: '7c2f0a4e9b1d3c5e7f9a1b3c5d7e9f1a' });
    replay.assertDone();
  });

  it('stops before any write when the account has no workers.dev subdomain and the bundle has crons', async () => {
    // Cloudflare refuses the cron trigger of such an account with 403 code 10063 after the upload.
    const { d, replay } = triggers('deploy stops before any write when the account has no workers.dev subdomain');
    const failure = d.deploy({ ...BUNDLE, kvNamespaces: { STATUS_KV: 'lw-edge-status' }, crons: ['* * * * *'] });
    await expect(failure).rejects.toMatchObject({ code: 'edge.compute.subdomain', context: { name: 'lw-edge', account: CLOUDFLARE.accountId } });
    await expect(failure).rejects.toThrow(`PUT /accounts/${CLOUDFLARE.accountId}/workers/subdomain`);
    replay.assertDone();
  });

  it('binds the KV namespace of the same title that exists and sends no cron triggers', async () => {
    const { d, replay } = triggers('deploy binds the KV namespace of the same title that exists');
    expect(await d.deploy({ ...BUNDLE, kvNamespaces: { STATUS_KV: 'lw-edge-status' } })).toEqual({ name: 'lw-edge', version: '7c2f0a4e9b1d3c5e7f9a1b3c5d7e9f1a' });
    replay.assertDone();
  });
});

describe('CloudflareComputeDriver Email Routing rules', () => {
  function routing(caseName: string) {
    const file = readReplayFile(recorded('cloudflare', 'compute-email-routing'));
    const replay = replayFetch(file.cases[caseName] ?? [], caseName);
    const factory = cloudflareDrivers.compute;
    if (factory === undefined) throw new Error('cloudflare has no compute driver');
    return { d: factory(NO_ZONE, { fetch: replay.fetch }) as ComputeDriver, replay };
  }

  it('finds the zone of a subdomain address and creates the rule after the upload', async () => {
    const { d, replay } = routing('deploy finds the zone of a subdomain address, uploads the script and creates the rule');
    const out = await d.deploy({ ...BUNDLE, emailRoutes: ['alerts@alerts.example.test'] });
    expect(out.emailRules).toEqual([{ address: 'alerts@alerts.example.test', rule: 'created' }]);
    replay.assertDone();
  });

  it('updates the rule of an address that another action takes', async () => {
    const { d, replay } = routing('deploy updates the rule of the address that forwards it elsewhere');
    expect((await d.deploy({ ...BUNDLE, emailRoutes: ['alerts@example.test'] })).emailRules).toEqual([{ address: 'alerts@example.test', rule: 'updated' }]);
    replay.assertDone();
  });

  it('writes nothing when the rule already sends the address to the script', async () => {
    const { d, replay } = routing('deploy leaves a rule that already sends the address to the script');
    expect((await d.deploy({ ...BUNDLE, emailRoutes: ['alerts@example.test'] })).emailRules).toEqual([{ address: 'alerts@example.test', rule: 'unchanged' }]);
    replay.assertDone();
  });

  it('stops before the upload when Email Routing is off for the zone', async () => {
    const { d, replay } = routing('deploy stops before the upload when Email Routing is off');
    await expect(d.deploy({ ...BUNDLE, emailRoutes: ['alerts@example.test'] })).rejects.toMatchObject({
      code: 'edge.compute.emailRouting',
      context: { address: 'alerts@example.test', zone: 'example.test', status: 'unconfigured' },
    });
    replay.assertDone();
  });
});
