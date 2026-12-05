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
