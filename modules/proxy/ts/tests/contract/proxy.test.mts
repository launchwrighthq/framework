import { runContract } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { DataImpulseProxyProvider, IpRoyalProxyProvider, MobileProxyProvider, WebshareProxyProvider } from '../../src/index.mts';
import { FakeProxyProvider, proxyContract } from '../../src/testing/index.mts';
import { CONTRACT_CASES, fixture, GATEWAY, recorded, recordedProbe } from '../support/recorded.mts';

const WEBSHARE = fixture('routes', 'webshare.json');
const MOBILE = fixture('routes', 'mobile.json');

describe('the proxy contract', () => {
  it('has the cases of fixtures/contract/proxy.cases.json, in order, as the Python suite does', () => {
    expect(proxyContract.cases.map((c) => c.name)).toEqual(CONTRACT_CASES.cases.map((c) => c.name));
  });
});

runContract(proxyContract, () => new FakeProxyProvider());

runContract(proxyContract, () => new FakeProxyProvider({}, { profile: 'fake_two' }));

runContract(
  proxyContract,
  () => new WebshareProxyProvider(WEBSHARE.config, { profile: 'webshare_dc', fetch: recorded(WEBSHARE.routes).fetch, probeFetch: recordedProbe }),
);

runContract(proxyContract, () => new DataImpulseProxyProvider(GATEWAY.dataimpulse, { probeFetch: recordedProbe }));

runContract(proxyContract, () => new IpRoyalProxyProvider(GATEWAY.iproyal, { profile: 'iproyal_de', probeFetch: recordedProbe }));

runContract(proxyContract, () => new MobileProxyProvider(MOBILE.config, { fetch: recorded(MOBILE.routes).fetch }));
