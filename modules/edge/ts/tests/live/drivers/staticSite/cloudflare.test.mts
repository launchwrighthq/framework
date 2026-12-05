// Records fixtures/replay/cloudflare/staticSite.json from a real account: `lw test --live cloudflare --record`.
// The contract cases make the Pages project `lw-site` with the domain www.example.test and deploy
// to it, so CLOUDFLARE_ACCOUNT_ID names an account where that project may exist.
import { live, liveEnv } from '@launchwrighthq/testing';
import { expect, it } from 'vitest';
import { CloudflareStaticSiteDriver } from '../../../../src/drivers/staticSite/cloudflare.mts';
import { staticSiteContract } from '../../../../src/testing/index.mts';
import { CLOUDFLARE, recorded } from '../../../support/providers.mts';
import { recordContract } from '../../../support/replay-recording.mts';

live('cloudflare')('CloudflareStaticSiteDriver', () => {
  it('records each staticSite contract case on a real Pages account', async () => {
    const env = liveEnv(['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']);
    const config = { apiToken: env.CLOUDFLARE_API_TOKEN, accountId: env.CLOUDFLARE_ACCOUNT_ID };
    const record = process.env.LW_TEST_RECORD_HTTP === '1';
    const file = await recordContract({
      provider: 'cloudflare',
      capability: 'staticSite',
      cases: staticSiteContract.cases,
      make: (fetchFn) => new CloudflareStaticSiteDriver(config, { fetch: fetchFn }),
      secrets: { CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN },
      replace: [[env.CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE.accountId]],
      fields: ['success', 'errors', 'messages', 'result', 'code', 'message', 'id', 'name', 'subdomain', 'production_branch', 'status', 'jwt', 'url', 'environment', 'project_name', 'successful_key_count', 'unsuccessful_keys'],
      scrub: { jwt: 'test-upload-jwt' },
      test: 'ts/tests/live/drivers/staticSite/cloudflare.test.mts',
      record,
    });
    expect(file).toBe(record ? recorded('cloudflare', 'staticSite') : null);
  });
});
