// Records fixtures/replay/bunny/staticSite.json from a real pull zone: `lw test --live bunny --record`.
// The contract cases make the storage zone `lw-site` the origin of the pull zone and add the
// hostname www.example.test, so BUNNY_STATIC_PULL_ZONE_ID names a pull zone for this test only.
import { live, liveEnv } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
import { BunnyStaticSiteDriver } from '../../../../src/drivers/staticSite/bunny.mts';
import { staticSiteContract } from '../../../../src/testing/index.mts';
import { BUNNY, recorded } from '../../../support/providers.mts';
import { recordContract } from '../../../support/replay-recording.mts';

live('bunny')('BunnyStaticSiteDriver', () => {
  it('records each staticSite contract case on a real pull zone', async () => {
    const env = liveEnv(['BUNNY_API_KEY', 'BUNNY_STATIC_PULL_ZONE_ID']);
    const config = { apiKey: env.BUNNY_API_KEY, pullZoneId: Number(env.BUNNY_STATIC_PULL_ZONE_ID) };
    const record = process.env.LW_TEST_RECORD_HTTP === '1';
    const file = await recordContract({
      provider: 'bunny',
      capability: 'staticSite',
      cases: staticSiteContract.cases,
      make: (fetchFn) => new BunnyStaticSiteDriver(config, { fetch: fetchFn }),
      secrets: { BUNNY_API_KEY: env.BUNNY_API_KEY },
      replace: [[env.BUNNY_STATIC_PULL_ZONE_ID, String(BUNNY.pullZoneId)]],
      fields: ['Id', 'Name', 'Password', 'StorageHostname', 'Region', 'Deleted', 'OriginType', 'StorageZoneId', 'Hostnames', 'Value', 'IsSystemHostname', 'EdgeRules', 'Guid', 'Description', 'ActionType', 'HttpCode', 'Message'],
      scrub: { Password: 'test-storage-password' },
      test: 'ts/tests/live/drivers/staticSite/bunny.test.mts',
      record,
    });
    expect(file).toBe(record ? recorded('bunny', 'staticSite') : null);
  });
});
