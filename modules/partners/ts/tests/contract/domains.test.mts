// Every driver of `partners.domains` runs the contract suite: the fake on its steps, and the
// Cloudflare driver on the recorded answers of the Cloudflare API v4.
import { runContract } from '@launchwrighthq/kernel/testing';
import { recordedFetch } from '@launchwrighthq/testing';
import { CloudflareDomainsDriver } from '../../src/drivers/domains/cloudflare.mts';
import { FakeDomainsDriver } from '../../src/drivers/domains/fake.mts';
import { domainsContract, domainsSubject } from '../../src/testing/domains.mts';

const CASES = { hostname: 'shop.partner.test', refused: 'bad.partner.test', zone: 'mirror.example' };

runContract(domainsContract, () =>
  domainsSubject(new FakeDomainsDriver().fail(CASES.refused, 'the provider refuses the hostname'), { ...CASES, held: {}, credential: 'no-credential' }),
);

const CLOUDFLARE = {
  apiToken: 'cf-contract-token-1',
  zoneId: '023e105f4ecef8ad9ca31a8372d0c353',
  accountId: '01a7362d577a6c3019a474fd6f485823',
  workerScript: 'links-worker',
};

runContract(domainsContract, () =>
  domainsSubject(new CloudflareDomainsDriver(CLOUDFLARE, { fetch: recordedFetch('fixtures/http/domains/cloudflare.json') }), {
    ...CASES,
    held: { hostnameId: '24c8c68e-bec2-49b6-868e-f06373780630', routeId: '9a7806061c88ada191ed06f989cc3da3', challengeRouteId: '9a7806061c88ada191ed06f989cc3da4' },
    credential: CLOUDFLARE.apiToken,
  }),
);

runContract(domainsContract, () =>
  domainsSubject(new CloudflareDomainsDriver({ ...CLOUDFLARE, accountId: undefined }, { fetch: recordedFetch('fixtures/http/domains/cloudflare.json') }), {
    ...CASES,
    held: { hostnameId: '24c8c68e-bec2-49b6-868e-f06373780630', routeId: '9a7806061c88ada191ed06f989cc3da3', challengeRouteId: '9a7806061c88ada191ed06f989cc3da4' },
    credential: CLOUDFLARE.apiToken,
  }),
);
